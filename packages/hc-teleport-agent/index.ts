import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

type OpencodeCommand = { template: string; description: string };
type OpencodeConfig = {
  command?: Record<string, OpencodeCommand>;
  skills?: { paths?: string[] };
};

type CommandInvocation = { sessionID: string; prompt: { text: string }; delivery: string };
type SkillInfo = { id: string; name: string; description: string; path: string; content: string };
type PluginContext = {
  command: { transform(edit: (editor: { add(definition: { name: string; description: string; execute(input: CommandInvocation): Promise<void> }): void }) => void): Promise<unknown> };
  skill: { transform(edit: (editor: { get(id: string): unknown; add(skill: SkillInfo): void }) => void): Promise<unknown> };
  session: { prompt(input: { sessionID: string; text: string; delivery: string }): Promise<unknown> };
};

const skillsDir = fileURLToPath(new URL("./skills", import.meta.url));
const promptFile = fileURLToPath(new URL("./prompts/hc-teleport.md", import.meta.url));

const skillFile = fileURLToPath(new URL("./skills/hc-teleport/SKILL.md", import.meta.url));

const promptParts = (): OpencodeCommand => {
  const text = readFileSync(promptFile, "utf8");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  const description = /^description: (.+)$/m.exec(match?.[1] ?? "")?.[1];
  if (match?.[2] === undefined || description === undefined) throw new Error(`malformed prompt: ${promptFile}`);
  return { template: match[2], description };
};

const skillParts = (): { name: string; description: string; content: string } => {
  const text = readFileSync(skillFile, "utf8");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  const name = /^name: (.+)$/m.exec(match?.[1] ?? "")?.[1];
  const description = /^description: (.+)$/m.exec(match?.[1] ?? "")?.[1];
  if (match?.[2] === undefined || name === undefined || description === undefined) throw new Error(`malformed skill: ${skillFile}`);
  return { name, description, content: match[2] };
};

// OpenCode 1.x registers a skills directory and a custom command only by
// mutating the merged config in the `config` hook. A user's own `hc-teleport`
// command wins over the default, and the skills directory is listed once
// however often the hook runs.
export const server = (): Promise<{ config: (config: OpencodeConfig) => Promise<void> }> =>
  Promise.resolve({
    config: (config: OpencodeConfig): Promise<void> => {
      config.command = { "hc-teleport": promptParts(), ...config.command };
      const paths = config.skills?.paths ?? [];
      config.skills = { ...config.skills, paths: paths.includes(skillsDir) ? paths : [...paths, skillsDir] };
      return Promise.resolve();
    },
  });

// OpenCode 2 registers a command and a skill only through the editors handed to
// `transform`, and has no skills directory source: the one skill is added from
// its file. A user's own `hc-teleport` skill wins, and setup adds it only once.
// The command sends the session the prompt body with `$ARGUMENTS` replaced by
// the text typed after the command, spliced in verbatim.
const setup = async (ctx: PluginContext): Promise<void> => {
  const { template, description } = promptParts();
  await ctx.command.transform((editor) => {
    editor.add({
      name: "hc-teleport",
      description,
      execute: async ({ sessionID, prompt, delivery }) => {
        await ctx.session.prompt({ ...prompt, sessionID, text: template.split("$ARGUMENTS").join(prompt.text), delivery });
      },
    });
  });
  await ctx.skill.transform((editor) => {
    if (editor.get("hc-teleport") !== undefined) return;
    const skill = skillParts();
    editor.add({ id: "hc-teleport", ...skill, path: skillFile });
  });
};

export default { id: "hc-teleport", server, setup };
