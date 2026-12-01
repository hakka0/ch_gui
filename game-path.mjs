import { realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function openGame(path = fileURLToPath(new URL('../test_ai/', import.meta.url))) {
  const requestedRoot = resolve(path);
  try {
    const gameRoot = realpathSync(requestedRoot);
    const publicDir = realpathSync(join(gameRoot, 'bachess', 'public'));
    if (!publicDir.startsWith(gameRoot + sep)) throw new Error('게임 공개 폴더가 저장소 밖에 있습니다.');
    const index = join(publicDir, 'index.html');
    const data = join(publicDir, 'js', 'data.js');
    const edits = join(publicDir, 'js', 'unit-edits.js');
    for (const file of [index, data, edits]) {
      if (realpathSync(file) !== file) throw new Error('게임 파일의 경로가 올바르지 않습니다.');
    }
    return { gameRoot, publicDir, data, editsFile: pathToFileURL(edits) };
  } catch (error) {
    throw new Error(`유닛 데이터 연동이 적용된 게임 저장소를 지정하세요. (${requestedRoot})`, { cause: error });
  }
}
