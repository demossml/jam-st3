import { homedir } from "node:os";
import { join } from "node:path";

export const appPaths = (env: NodeJS.ProcessEnv = process.env) => {
  const home = env.HOME ?? homedir();
  const t3Home = env.T3CODE_HOME ?? join(home, ".t3");
  const configDir = env.ST3_CONFIG_DIR ?? join(home, ".config", "st3");
  const dataDir = env.ST3_DATA_DIR ?? join(home, ".local", "share", "st3");
  return {
    home,
    t3Home,
    settings: join(t3Home, "userdata", "settings.json"),
    configDir,
    config: env.ST3_CONFIG ?? join(configDir, "config.json"),
    dataDir,
    db: join(dataDir, "bridge.sqlite"),
  };
};

export const personalSkillDirs = (env: NodeJS.ProcessEnv = process.env) => {
  const { home } = appPaths(env);
  return [
    join(home, ".claude", "skills", "st3"),
    join(home, ".agents", "skills", "st3"),
    join(home, ".opencode", "skills", "st3"),
    join(home, ".gemini", "config", "skills", "st3"),
  ];
};

export const projectSkillDirs = (projectDir: string) => [
  join(projectDir, ".claude", "skills", "st3"),
  join(projectDir, ".agents", "skills", "st3"),
  join(projectDir, ".opencode", "skills", "st3"),
  join(projectDir, ".gemini", "skills", "st3"),
];
