import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';
import { catalog } from './index.ts';

test('budget drops hints before whole rows and excludes manual skills', () => {
  const skills = [{name:'hc',filePath:'/a'}, {name:'other',filePath:'/b'}, {name:'hidden',filePath:'/c',disableModelInvocation:true}];
  const full = catalog(skills, 1500).body;
  assert.match(full, /herdr-core/);
  assert.doesNotMatch(full, /hidden/);
  const limit = countTokens(`<skills>\n${full}\n</skills>`) - 1;
  const lean = catalog(skills, limit);
  assert.equal(lean.omitted, 0);
  assert.ok(lean.body.endsWith('hc: /a\nother: /b'));
  assert.ok(countTokens(`<skills>\n${lean.body}\n</skills>`) <= limit);
  assert.deepEqual(catalog(skills, 1), {body:'',omitted:2});
});

test('Pi auto-discovers extension, sends compact first prompt and expands manual command', async t => {
  const dir = mkdtempSync(`${tmpdir()}/pi-skills-`);
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body).messages);
    res.writeHead(200, {'Content-Type':'text/event-stream'});
    res.end('data: {"id":"local","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const provider = {api:'openai-completions',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'mock',models:[{id:'fixture'}]};
  writeFileSync(`${dir}/models.json`,JSON.stringify({providers:{local:provider}}));
  writeFileSync(`${dir}/settings.json`,JSON.stringify({enableSkillCommands:false}));
  for (const name of ['hc','manual']) {
    mkdirSync(`${dir}/skills/${name}`,{recursive:true});
    writeFileSync(`${dir}/skills/${name}/SKILL.md`,`---\nname: ${name}\ndescription: DESCRIPTION_MARKER\ndisable-model-invocation: ${name==='manual'}\n---\nBODY_${name}\n`);
  }
  const run = async prompt => {
    const pending = promisify(execFile)('pi',['--agent-dir',dir,'--offline','--no-session','--model','local/fixture','-p',prompt],{cwd:dir,env:{HOME:dir,PATH:process.env.PATH},timeout:15000});
    pending.child.stdin.end();
    const {stderr} = await pending;
    assert.doesNotMatch(stderr,/Failed to load|Error loading/);
    return requests.at(-1);
  };
  const baseline = await run('hey!');
  assert.match(baseline[0].content,/DESCRIPTION_MARKER/);
  mkdirSync(`${dir}/extensions`);
  symlinkSync(import.meta.dirname,`${dir}/extensions/compact-skills`);
  const compact = await run('hey!');
  assert.match(compact[0].content,/hc: .*SKILL.md — herdr-core/);
  assert.doesNotMatch(JSON.stringify(compact),/DESCRIPTION_MARKER|BODY_|skills\/manual/);
  const strip = s => s.replace(/<skills>[\s\S]*?<\/skills>/,'');
  assert.equal(strip(compact[0].content),strip(baseline[0].content));
  const explicit = await run('/skill:manual example');
  assert.match(JSON.stringify(explicit),/BODY_manual/);
});
