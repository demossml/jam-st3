export class BoardHttpError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(message: string, status: number, detail = "") {
    super(message);
    this.name = "BoardHttpError";
    this.status = status;
    this.detail = detail;
  }
}

export class BoardConflictError extends BoardHttpError {
  constructor(message: string, status: number, detail = "") {
    super(message, status, detail);
    this.name = "BoardConflictError";
  }
}
