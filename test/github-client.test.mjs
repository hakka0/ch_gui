import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditConflict, serializeEdits } from '../web/catalog.js';
import { createGitHubEditor } from '../web/github-client.js';

const head = 'a'.repeat(40);
const saved = 'b'.repeat(40);
const blob = 'c'.repeat(40);
const nextBlob = 'd'.repeat(40);
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a26sAAAAASUVORK5CYII=';
const token = 'github_pat_test_fixture';
const model = {
  units: (value) => ({ ...value, units: [] }),
  changeUnit(current, loadout, method, body, images) {
    assert.equal(method, 'POST');
    assert.equal(images.length, 1);
    if (current.revision !== body.revision) throw new EditConflict();
    current.edits[body.key] = { name: '새 학생', portrait: images[0].file };
    return body.key;
  },
};

function snapshot() {
  const file = (edits) => ({ object: { oid: blob, text: serializeEdits(edits) } });
  return { data: { repository: { viewerPermission: 'ADMIN', ref: { target: {
    oid: head, units: file({}), loadout: file({ items: {}, synergies: {} }),
  } } } } };
}

test('a save commits the settings and PNG together and checks the expected branch head', async () => {
  const calls = [];
  const github = createGitHubEditor(token, model, async (url, options) => {
    calls.push(url);
    assert.equal(url, 'https://api.github.com/graphql');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.redirect, 'error');
    const { query, variables } = JSON.parse(options.body);
    if (query.includes('query EditorCatalog')) return Response.json(snapshot());
    assert.equal(variables.input.expectedHeadOid, head);
    assert.deepEqual(variables.input.branch, { repositoryNameWithOwner: 'hakka0/test_ai', branchName: 'main' });
    const [settings, image] = variables.input.fileChanges.additions;
    assert.equal(variables.path, 'bachess/public/js/unit-edits.js');
    assert.equal(settings.path, variables.path);
    const filename = image.path.split('/').at(-1);
    assert.match(filename, /^portrait-[a-f0-9]{64}\.png$/);
    assert.equal(image.path, 'bachess/public/units/custom/' + filename);
    assert.match(Buffer.from(settings.contents, 'base64').toString('utf8'), /새 학생/);
    assert.equal(image.contents, png);
    return Response.json({ data: { createCommitOnBranch: { commit: { oid: saved, file: { object: { oid: nextBlob } } } } } });
  });
  const result = await github.request('units', 'POST', { key: 'student', revision: blob, images: { portrait: png } });
  assert.equal(result.revision, nextBlob);
  assert.equal(result.commit, saved);
  assert.equal(calls.length, 2);
});

test('a stale edit never calls the commit mutation and a branch race reports a conflict', async () => {
  let writes = 0;
  const client = createGitHubEditor(token, model, async (_url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.includes('query EditorCatalog')) return Response.json(snapshot());
    writes++;
    return Response.json({ errors: [{ message: 'Expected branch to point to the expected head OID' }] });
  });
  const body = { key: 'student', images: { portrait: png } };
  await assert.rejects(client.request('units', 'POST', { ...body, revision: head }), EditConflict);
  assert.equal(writes, 0);
  await assert.rejects(client.request('units', 'POST', { ...body, revision: blob }), EditConflict);
  assert.equal(writes, 1);
});

test('Pages requests never receive the token and accept deployments containing the saved commit', async () => {
  const client = createGitHubEditor(token, model, async (url, options) => {
    if (url instanceof URL) {
      assert.equal(url.origin, 'https://hakka0.github.io');
      assert.equal(url.pathname, '/test_ai/source-version.json');
      assert.equal(options.headers, undefined);
      assert.equal(options.credentials, 'omit');
      return Response.json({ commit: head });
    }
    assert.match(url, new RegExp(`/compare/${saved}\\.\\.\\.${head}\\?`));
    return Response.json({ status: 'ahead' });
  });
  assert.equal(await client.isDeployed(saved), true);
});
