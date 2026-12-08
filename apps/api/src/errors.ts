import { ERRORS, message, type ErrorBody, type ErrorCode } from '@ship/shared';

/** A refusal with SPEC copy. Thrown from routes; the error handler turns it into an ErrorBody. */
export class ApiError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code: ErrorCode,
    vars: Record<string, string> = {},
    readonly details?: Record<string, unknown>,
  ) {
    super(message(code, vars));
    const spec = ERRORS[code];
    this.statusCode = 'status' in spec ? spec.status : 422;
  }

  body(): ErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details && { details: this.details }),
      },
    };
  }
}
