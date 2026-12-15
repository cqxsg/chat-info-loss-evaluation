import { docker } from './docker.mjs';
import { IntegrationError } from '../../../tools/construction/protocol.mjs';

const codeFor = (baseCommit, cwd) => String.raw`import json,subprocess
from pathlib import Path
root=Path(${JSON.stringify(cwd)})
def git(*args):
 p=subprocess.run(['git','-C',str(root),*args],capture_output=True,text=True,timeout=20)
 if p.returncode: raise RuntimeError(p.stderr[-1000:])
 return p.stdout
diff=git('diff','--no-ext-diff','--no-textconv','${baseCommit}','--','.')
untracked=git('ls-files','--others','--exclude-standard','-z').split('\0')
extra=[]
for name in filter(None,untracked):
 p=root/name
 if p.is_file() and not p.is_symlink() and p.stat().st_size<=65536:
  try: extra.append('\nNEW FILE '+name+'\n'+p.read_text())
  except UnicodeError: extra.append('\nNEW BINARY FILE '+name)
 else: extra.append('\nNEW FILE (content unavailable) '+name)
combined=diff+''.join(extra)
print(json.dumps(dict(diff=combined[:65536],codeTruncated=len(combined)>65536,facts=dict(hasChanges=bool(diff or any(untracked))))))
`;
export function publicEvents(events, turn, limit = 65536) {
  const evidence = {}; let remaining = limit, truncated = false;
  // Keep the newest public events, so the completion answer remains visible.
  for (const event of [...events].reverse()) {
    let text;
    if (['assistant/message', 'tool/result'].includes(event.type)) text = (event.data.message.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
    else if (event.type === 'tool/call') text = `${event.data.name}: ${event.data.arguments}`;
    if (!text) continue;
    if (text.length > remaining) truncated = true;
    if (remaining > 0) evidence[`T${turn}:E${event.seq}`] = text.slice(-remaining);
    remaining = Math.max(0, remaining - text.length);
  }
  return { evidence: Object.fromEntries(Object.entries(evidence).reverse()), truncated };
}
export async function observe({ container, events, turn, signal, baseCommit, cwd }) {
  if (!/^[a-f0-9]{40,64}$/.test(baseCommit) || typeof cwd !== 'string') throw new IntegrationError('observation_configuration');
  const result = await docker(['exec', container, 'python3', '-c', codeFor(baseCommit, cwd)], { timeout: 60000, signal, maxBytes: 1024 * 1024 });
  if (result.code !== 0 || result.timedOut || result.aborted || result.truncated) throw new IntegrationError('observation_failure', result.stderr.slice(-1000));
  const code = JSON.parse(result.stdout), visible = publicEvents(events, turn);
  const evidence = { ...visible.evidence, [`T${turn}:diff`]: code.diff || '(no code diff)', [`T${turn}:facts`]: JSON.stringify(code.facts) };
  return { turn, facts: code.facts, evidence, publicText: Object.values(visible.evidence).join('\n'), truncated: code.codeTruncated || visible.truncated,
    truncation: { code: code.codeTruncated, events: visible.truncated } };
}
