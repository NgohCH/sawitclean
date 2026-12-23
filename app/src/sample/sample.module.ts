import { Module, type DynamicModule, type LogLevel, type LoggerService } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { SAMPLE_LOGGING, SampleRunner } from './runner';
import { SampleController, SampleSettingsController } from './sample.controller';
import { SampleService } from './sample.service';

@Module({})
export class SampleModule {
  /** `logging`: what the whole application logs (runner.ts puts it back). */
  static register(logging: false | LoggerService | LogLevel[] = false): DynamicModule {
    return {
      module: SampleModule,
      imports: [ProjectsModule],
      controllers: [SampleController, SampleSettingsController],
      providers: [SampleService, SampleRunner, { provide: SAMPLE_LOGGING, useValue: logging }],
    };
  }
}
