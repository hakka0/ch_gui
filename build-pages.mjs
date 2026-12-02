import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const game = resolve(process.argv[2] ?? '../test_ai');
const output = resolve(process.argv[3] ?? 'dist-pages');
const gameJs = join(game, 'bachess/public/js');
const editor = join(output, 'editor');
const js = join(output, 'js');
const modules = ['loadout.js', 'pc-students.js', 'rule-area.js', 'rule-schema.js', 'rule-visuals.js', 'sprites.js', 'student-roster.js'];
await Promise.all([mkdir(js, { recursive: true }), cp(new URL('./web/', import.meta.url), editor, { recursive: true })]);
await Promise.all(modules.map((name) => copyFile(join(gameJs, name), join(js, name))));
const source = await readFile(join(gameJs, 'data.js'), 'utf8');
const mode = /export const PC_MODE = [^\n]+;/;
if (!mode.test(source)) throw new Error('게임의 PC 데이터 진입점을 확인할 수 없습니다.');
await Promise.all([
  writeFile(join(js, 'data.js'), source.replace(mode, 'export const PC_MODE = true;')),
  writeFile(join(js, 'unit-edits.js'), 'export default {};\n'),
  writeFile(join(js, 'loadout-edits.js'), 'export default { items: {}, synergies: {} };\n'),
]);
const editorIndex = join(editor, 'index.html');
const html = await readFile(editorIndex, 'utf8');
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'",
  "img-src 'self' blob: data: https://raw.githubusercontent.com",
  "connect-src 'self' https://api.github.com", "base-uri 'none'", "form-action 'none'",
].join('; ');
await writeFile(editorIndex, html
  .replace('<html lang="ko">', '<html lang="ko" data-editor-mode="pages">')
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${policy}">`));
await writeFile(join(output, 'index.html'), `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=./editor/">
  <title>샬레 오토 배틀 편집기</title>
</head>
<body><a href="./editor/">편집기 열기</a></body>
</html>
`);
