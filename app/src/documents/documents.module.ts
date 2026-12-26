import { Module } from '@nestjs/common';
import { ChangesModule } from '../changes/changes.module';
import { ProjectsModule } from '../projects/projects.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { GuideController } from './guide.controller';
import { GuideService } from './guide.service';
import { DocumentTemplatesController } from './templates.controller';
import { DocumentTemplatesService } from './templates.service';

@Module({
  imports: [ProjectsModule, ChangesModule],
  controllers: [DocumentsController, DocumentTemplatesController, GuideController],
  providers: [DocumentsService, DocumentTemplatesService, GuideService],
})
export class DocumentsModule {}
