import type { ToolInvocation } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { withSkillPresentation } from './skill-tool-presentation';

function recordedSkill(file = ''): ToolInvocation {
  return {
    id: file || 'main',
    session_id: 'session',
    name: 'load_skill',
    state: 'succeeded',
    input: { skill_id: 'work-with-ndp', file, files: null },
    output: { skill_id: 'work-with-ndp', file, path: 'D:/skills/work-with-ndp/SKILL.md' },
    presentation: {
      action: 'Load skill',
      subject: 'skill-name',
      summary: '',
      blocks: [
        { id: 'skill-name', type: 'text', text: 'work-with-ndp' },
        {
          id: 'content',
          type: 'markdown',
          text: file
            ? '# Discover scientific collections\n\nRead actual measurements.'
            : '# Work with NDP\n\nFind the relevant observations.',
        },
      ],
    },
  };
}

describe('skill observations at three levels', () => {
  it('counts distinct batched files and preserves modern declared presentations', () => {
    const tool = recordedSkill('references/catalog.md');
    tool.input = {
      kwargs: {
        skill_id: 'work-with-ndp',
        file: 'references/catalog.md',
        files: ['references/catalog.md', 'references/streams.md'],
      },
    };
    expect(withSkillPresentation(tool).presentation?.blocks[0].text).toBe('2 reference files');
    const modern = {
      ...tool,
      presentation: {
        action: 'Read skill reference',
        subject: 'skill-reference',
        summary: 'Scientific data',
        blocks: [{ id: 'skill-reference', type: 'text' as const, text: 'references/catalog.md' }],
      },
    };
    expect(withSkillPresentation(modern)).toEqual(modern);
    const failed = { ...tool, state: 'failed' as const, error: 'Reference not found' };
    expect(withSkillPresentation(failed)).toBe(failed);
  });
});
