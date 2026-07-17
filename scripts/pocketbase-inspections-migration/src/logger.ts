const SECRET_PATTERNS = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
  /("?(?:token|password|secret|authorization)"?\s*[:=]\s*")([^"]+)(")/gi
];

export function sanitize(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text
    .replace(SECRET_PATTERNS[0], "$1<redacted>")
    .replace(SECRET_PATTERNS[1], "$1<redacted>$3");
}

export class Logger {
  info(message: string, data?: unknown): void {
    this.write("info", message, data);
  }
  warn(message: string, data?: unknown): void {
    this.write("warn", message, data);
  }
  error(message: string, data?: unknown): void {
    this.write("error", message, data);
  }
  private write(level: string, message: string, data?: unknown): void {
    const line = { ts: new Date().toISOString(), level, message, ...(data === undefined ? {} : { data }) };
    process.stdout.write(`${sanitize(line)}\n`);
  }
}

export const logger = new Logger();
