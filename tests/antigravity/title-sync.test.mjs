import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyTagPrefix, stripKnownTagPrefixes } from '../../plugins/agy-session-tags/sidecars/tag-manager/lib/title-sync.mjs';

describe('title-sync', () => {
  it('adds tag prefixes cleanly to plain title', () => {
    const out = applyTagPrefix('登录页重构', ['工作', '高优'], ['工作', '高优']);
    assert.equal(out, '[工作][高优] 登录页重构');
  });

  it('replaces existing known tag prefixes without duplicating them', () => {
    const out = applyTagPrefix('[工作][高优] 登录页重构', ['工作'], ['工作', '高优']);
    assert.equal(out, '[工作] 登录页重构');
  });

  it('removes all known prefixes when no tags remain', () => {
    const out = applyTagPrefix('[工作] 登录页重构', [], ['工作']);
    assert.equal(out, '登录页重构');
  });

  it('preserves unrelated bracket prefixes like [RFC]', () => {
    const stripped = stripKnownTagPrefixes('[工作] [RFC] Auth API', ['工作']);
    assert.equal(stripped, '[RFC] Auth API');
    const out = applyTagPrefix('[RFC] Auth API', ['调研'], ['调研']);
    assert.equal(out, '[调研] [RFC] Auth API');
  });

  it('handles tag rename by stripping previous tag name', () => {
    const out = applyTagPrefix('[旧标签] 排查超时', ['新标签'], ['旧标签', '新标签']);
    assert.equal(out, '[新标签] 排查超时');
  });
});
