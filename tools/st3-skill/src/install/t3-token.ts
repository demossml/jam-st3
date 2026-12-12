import { execFileSync } from "node:child_process";

export const issueT3Token = () => {
  try {
    const output = execFileSync(
      "t3",
      ["auth", "session", "issue", "--ttl", "30d", "--label", "st3-board"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return output.match(/^Token:\s*(\S+)\s*$/m)?.[1] ?? null;
  } catch {
    return null;
  }
};
