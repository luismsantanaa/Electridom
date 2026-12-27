import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { AuditLog } from '../../../common/entities/audit-log.entity';
import { AuditAction } from '../../../common/types/audit.types';
import { LlmGateway } from '../../llm/llm.gateway';
import {
  AiProposal,
  describeRun,
  reviewAnswer,
  SYSTEM_PROMPT,
} from '../ai-proposal';
import { ProjectVersion } from '../entities/project-version.entity';
import { ProjectsAppService } from './projects-app.service';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AiProposalsService {
  private readonly logger = new Logger(AiProposalsService.name);

  constructor(
    private readonly projects: ProjectsAppService,
    private readonly llm: LlmGateway,
    private readonly config: ConfigService,
    @InjectRepository(ProjectVersion)
    private readonly versions: Repository<ProjectVersion>,
    @InjectRepository(AuditLog)
    private readonly audit: Repository<AuditLog>,
  ) {}

  async status(userId: string) {
    const [{ available, external }, used] = await Promise.all([
      this.llm.status(),
      this.usedToday(userId),
    ]);
    const limit = this.dailyLimit();
    return { available, external, left: Math.max(0, limit - used), limit };
  }

  async create(
    userId: string,
    projectId: string,
    versionId: string,
  ): Promise<AiProposal> {
    const { version } = await this.projects.findVersion(
      userId,
      projectId,
      versionId,
    );
    const { input, result } = version;
    if (!input || !result) {
      throw new BadRequestException(
        'Esta versión es del motor anterior y no guarda la corrida completa',
      );
    }
    if (!input.equipment.length) {
      throw new BadRequestException('La versión no tiene equipos que agrupar');
    }
    const { available, left, limit } = await this.status(userId);
    if (!available) {
      throw new ServiceUnavailableException(
        'No hay un servicio de IA configurado. El resto del programa funciona igual.',
      );
    }
    if (left === 0) {
      throw new HttpException(
        `Llegaste al límite de ${limit} consultas a la IA por día`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Counted before asking: a failed answer costs the same
    await this.audit.save({ userId, action: AuditAction.AI_PROPOSAL });
    const answer = await this.llm
      .generate({
        systemPrompt: SYSTEM_PROMPT,
        userPrompt: describeRun(input, result),
        temperature: 0.2,
        maxTokens: 2000,
      })
      .catch((error: Error) => {
        this.logger.warn(`The AI did not answer: ${error.message}`);
        throw new BadGatewayException('La IA no respondió. Intenta más tarde.');
      });

    let reviewed: ReturnType<typeof reviewAnswer>;
    try {
      reviewed = reviewAnswer(answer.content, input, result);
    } catch (error) {
      this.logger.warn(
        `The AI answered something else: ${(error as Error).message}`,
      );
      throw new BadGatewayException(
        'La IA respondió algo que no se puede usar. Intenta de nuevo.',
      );
    }

    const proposal: AiProposal = {
      createdAt: new Date().toISOString(),
      model: answer.model,
      ...reviewed,
    };
    await this.versions.update(version.id, { aiProposal: proposal });
    return proposal;
  }

  private dailyLimit(): number {
    return Number(this.config.get('AI_DAILY_LIMIT', 10));
  }

  private usedToday(userId: string): Promise<number> {
    return this.audit.count({
      where: {
        userId,
        action: AuditAction.AI_PROPOSAL,
        createdAt: MoreThan(new Date(Date.now() - DAY_MS)),
      },
    });
  }
}
