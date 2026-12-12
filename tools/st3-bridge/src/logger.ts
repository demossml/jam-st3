export type ILogLevel = "info" | "warn" | "error";
export type ILogFields = Record<string, unknown>;

export type ILogger = {
  log: (level: ILogLevel, message: string, fields?: ILogFields) => void;
  info: (message: string, fields?: ILogFields) => void;
  warn: (message: string, fields?: ILogFields) => void;
  error: (message: string, fields?: ILogFields) => void;
};

export const createLogger = (
  sink: (line: string) => void,
  base: ILogFields = {},
): ILogger => {
  const emit = (level: ILogLevel, message: string, fields?: ILogFields) => {
    sink(
      JSON.stringify({
        ...base,
        ...fields,
        ts: new Date().toISOString(),
        level,
        message,
      }),
    );
  };
  return {
    log: emit,
    info: (message, fields) => emit("info", message, fields),
    warn: (message, fields) => emit("warn", message, fields),
    error: (message, fields) => emit("error", message, fields),
  };
};
