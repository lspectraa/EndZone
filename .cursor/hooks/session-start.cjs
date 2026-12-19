/**
 * sessionStart: env only. additional_context races and must not be used.
 * In package.json "type": "module" repos this file must stay .cjs.
 */
const fs = require("node:fs");
try {
  fs.readFileSync(0, "utf8");
} catch {
  /* ignore */
}

const payload = {
  env: {
    AGENT_VAULT: "docs",
    AGENT_PLAYBOOK: "docs/playbook.md",
    AGENT_SKILLS: "skills",
  },
};
process.stdout.write(JSON.stringify(payload));
