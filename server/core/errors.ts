/** Business error with a stable code and a message that is safe to show to the user. */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

/** The batch was stopped on purpose (Cancel, wallets locked, app closing) at a safe point. */
export class StopSignal extends Error {
  readonly kind: 'cancel' | 'pause';
  constructor(kind: 'cancel' | 'pause') {
    super(kind);
    this.name = 'StopSignal';
    this.kind = kind;
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
