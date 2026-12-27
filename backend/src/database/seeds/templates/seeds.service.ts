import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { InstallationType } from '../../../modules/installation-types/entities/installation-type.entity';
import { EnvironmentType } from '../../../modules/environment-types/entities/environment-type.entity';
import { ArtifactType } from '../../../modules/artifact-types/entities/artifact-type.entity';
import * as fs from 'fs';
import * as path from 'path';

interface InstallationTypeSeed {
  id: string;
  name: string;
  description: string;
  active: boolean;
  usrCreate: string;
}

interface EnvironmentTypeSeed {
  id: string;
  name: string;
  description: string;
  active: boolean;
  installationTypeId: string;
  usrCreate: string;
  usrUpdate: string;
}

interface ArtifactTypeSeed {
  id: string;
  name: string;
  description?: string;
  active: boolean;
  environmentTypeId: string;
  power: number;
  voltage: number;
  usrCreate: string;
  usrUpdate: string;
}

function getSeedFilePath(filename: string): string {
  const distPath = path.join(
    process.cwd(),
    'dist',
    'src',
    'database',
    'seeds',
    filename,
  );
  const srcPath = path.join(
    process.cwd(),
    'src',
    'database',
    'seeds',
    filename,
  );
  return fs.existsSync(distPath) ? distPath : srcPath;
}

const installationTypes = JSON.parse(
  fs.readFileSync(getSeedFilePath('InstallationTypes.json'), 'utf-8'),
) as InstallationTypeSeed[];

const environmentTypes = JSON.parse(
  fs.readFileSync(getSeedFilePath('EnvironmentTypes.json'), 'utf-8'),
) as EnvironmentTypeSeed[];

const artifactTypes = JSON.parse(
  fs.readFileSync(getSeedFilePath('ArtifactTypes.json'), 'utf-8'),
) as ArtifactTypeSeed[];

@Injectable()
export class SeedsService {
  constructor(
    @InjectRepository(InstallationType)
    private readonly installationTypeRepository: Repository<InstallationType>,
    @InjectRepository(EnvironmentType)
    private readonly environmentTypeRepository: Repository<EnvironmentType>,
    @InjectRepository(ArtifactType)
    private readonly artifactTypeRepository: Repository<ArtifactType>,
  ) {}

  async seed(): Promise<void> {
    try {
      // Verificar si ya existen datos
      const [
        instalacionesCount,
        ambientesCount,
        artefactosCount,
      ] = await Promise.all([
        this.installationTypeRepository.count(),
        this.environmentTypeRepository.count(),
        this.artifactTypeRepository.count(),
      ]);

      if (instalacionesCount === 0) {
        await this.seedInstallationTypes();
      }

      if (ambientesCount === 0) {
        await this.seedEnvironmentTypes();
      }

      if (artefactosCount === 0) {
        await this.seedArtifactTypes();
      }

    } catch (error) {
      console.error('Error al realizar el seed:', error);
      throw error;
    }
  }

  private async seedInstallationTypes(): Promise<void> {
    const installations = installationTypes.map((installation) => ({
      id: installation.id,
      name: installation.name,
      description: installation.description,
      active: installation.active,
      usrCreate: installation.usrCreate,
      usrUpdate: installation.usrCreate,
    }));

    await this.installationTypeRepository.save(installations);
    console.log('Installation types seeded successfully');
  }

  private async seedEnvironmentTypes(): Promise<void> {
    const environments = environmentTypes.map((environment) => ({
      id: environment.id,
      name: environment.name,
      description: environment.description,
      active: environment.active,
      installationType: { id: environment.installationTypeId },
      usrCreate: environment.usrCreate,
      usrUpdate: environment.usrUpdate,
    }));

    await this.environmentTypeRepository.save(environments);
    console.log('Environment types seeded successfully');
  }

  private async seedArtifactTypes(): Promise<void> {
    const artifacts = artifactTypes.map((artifact) => ({
      id: artifact.id,
      name: artifact.name,
      description: artifact.description || '',
      active: artifact.active,
      power: artifact.power,
      voltage: artifact.voltage,
      environmentType: { id: artifact.environmentTypeId },
      usrCreate: artifact.usrCreate,
      usrUpdate: artifact.usrUpdate,
    }));

    await this.artifactTypeRepository.save(artifacts);
    console.log('Artifact types seeded successfully');
  }


  async onModuleInit() {
    try {
      console.log('Iniciando seeds...');

      // Convertir IDs numéricos a strings para installation_types
      const installationTypesFormatted = installationTypes.map((type) => ({
        ...type,
        id: type.id,
      }));
      await this.installationTypeRepository.save(installationTypesFormatted);
      console.log('Installation types seeds completed.');

      // Convertir IDs numéricos a strings para environment_types
      const environmentTypesFormatted = environmentTypes.map((type) => ({
        ...type,
        id: type.id,
        installationType: { id: type.installationTypeId },
      }));
      await this.environmentTypeRepository.save(environmentTypesFormatted);
      console.log('Environment types seeds completed.');

      // Convertir IDs numéricos a strings para artifact_types
      const artifactTypesFormatted = artifactTypes.map((type) => ({
        ...type,
        id: type.id,
        name: type.name,
        power: type.power,
        voltage: type.voltage,
        environmentType: { id: type.environmentTypeId },
      }));
      await this.artifactTypeRepository.save(artifactTypesFormatted);
      console.log('Artifact types seeds completed.');
    } catch (error) {
      console.error('Error al ejecutar seeds:', error);
    }
  }
}
