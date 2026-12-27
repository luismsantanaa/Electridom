import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  StreamableFile,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ResultDto } from '../dtos/result.dto';
import { PaginatedResultDto } from '../dtos/paginated-result.dto';

@Injectable()
export class TransformInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    return next.handle().pipe(
      map((data) => {
        // Si la respuesta ya es un ResultDto o PaginatedResultDto, la devolvemos tal cual
        if (data instanceof ResultDto || data instanceof PaginatedResultDto) {
          return data;
        }

        // Un archivo se entrega tal cual
        if (data instanceof StreamableFile) return data;

        // Si la respuesta tiene metadata de paginación, usamos PaginatedResultDto

        if (data?.meta) {
          return PaginatedResultDto.success(
            data.data,

            Number(data.meta?.totalItems ?? 0),

            data.meta,
          );
        }

        // Para cualquier otra respuesta, usamos ResultDto
        return ResultDto.success(data);
      }),
    );
  }
}
