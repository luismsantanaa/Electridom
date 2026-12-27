import {
  All,
  Controller,
  Headers,
  Logger,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity';
import { PlansGatewayService } from './plans-gateway.service';

/**
 * Proxies /api/drawings/* to the Python plan-service.
 * Used by the DrawingViewer component for geometry visualization.
 * Large DXF files may take several minutes to parse.
 */
@ApiTags('Drawings Gateway')
@Controller('drawings')
export class DrawingsGatewayController {
  private readonly logger = new Logger(DrawingsGatewayController.name);

  constructor(private readonly plansGatewayService: PlansGatewayService) {}

  /** /api/drawings/* (parse, geometry, etc.) */
  @All('*path')
  @ApiOperation({ summary: 'Proxy drawings requests to plan-service' })
  async proxyAll(
    @Req() req: Request,
    @Res() res: Response,
    @Headers() headers: Record<string, string>,
    @CurrentUser() user: User,
  ): Promise<void> {
    const raw = req.params.path;
    const path = Array.isArray(raw) ? raw.join('/') : raw || '';
    const fullPath = path ? `/${path}` : '';

    this.logger.debug(
      `Proxying ${req.method} /api/drawings${fullPath} to plan-service`,
    );

    const contentType = String(headers['content-type'] || '');
    if (contentType.includes('multipart/form-data')) {
      await this.plansGatewayService.proxyMultipart(
        req,
        res,
        fullPath,
        user.id,
        '/api/drawings',
      );
      return;
    }

    const result = await this.plansGatewayService.proxyRequest(
      req.method,
      fullPath,
      req.body,
      user.id,
      headers,
      req.query as Record<string, unknown>,
      '/api/drawings',
    );

    if (res.headersSent) {
      return;
    }

    res.status(result.status).json(result.data);
  }
}