import { ComfyWorkflow, WorkflowError } from './workflow';
import { modelsFrom, workflowFrom, workflowsFrom } from './workflow.provider';

const GRAPH: ComfyWorkflow = {
  '6': {
    class_type: 'CLIPTextEncode',
    inputs: { text: '' },
    _meta: { title: 'Positive Prompt' },
  },
};

describe('model configuration validation', () => {
  it.each([null, [], 'model.safetensors', 42])(
    'rejects a config that is not an object of files: %j',
    (entry) => {
      expect(() =>
        modelsFrom('models.json', () => JSON.stringify(entry)),
      ).toThrow(WorkflowError);
    },
  );
  it.each([
    { checkpoint: 42 },
    { clip: '' },
    { vae: '  ' },
    { checkpont: 'x' },
  ])('rejects a malformed model override: %j', (entry) => {
    expect(() =>
      modelsFrom('models.json', () => JSON.stringify(entry)),
    ).toThrow(WorkflowError);
  });
  it('normalizes filenames while leaving missing overrides absent', () => {
    expect(
      modelsFrom('models.json', () =>
        JSON.stringify({ checkpoint: ' model.safetensors ' }),
      ),
    ).toEqual({ checkpoint: 'model.safetensors' });
  });
  it('is empty when no path is set', () => {
    expect(modelsFrom(undefined)).toEqual({});
  });
});

describe('deciding whether image generation is configured', () => {
  it('is off when nothing was asked for', () => {
    for (const nothing of [undefined, null, '', '   ']) {
      expect(workflowFrom(nothing, () => GRAPH)).toBeNull();
    }
  });

  it('does not even look at a file when the path is empty', () => {
    const load = jest.fn();

    workflowFrom(undefined, load);

    expect(load).not.toHaveBeenCalled();
  });

  it('loads the graph when a path is given', () => {
    expect(workflowFrom('workflows/companion.json', () => GRAPH)).toBe(GRAPH);
  });

  it('refuses to start when a configured path is broken', () => {
    const broken = () => {
      throw new WorkflowError('no Positive Prompt node');
    };

    expect(() => workflowFrom('workflows/typo.json', broken)).toThrow(
      WorkflowError,
    );
  });

  it('passes an absolute path through unchanged', () => {
    const seen: string[] = [];
    const absolute =
      process.platform === 'win32' ? 'C:\\g\\w.json' : '/g/w.json';

    workflowFrom(absolute, (p) => {
      seen.push(p);
      return GRAPH;
    });

    expect(seen[0]).toBe(absolute);
  });

  it('resolves a relative path against the working directory', () => {
    const seen: string[] = [];

    workflowFrom('workflows/companion.json', (p) => {
      seen.push(p);
      return GRAPH;
    });

    expect(seen[0]).toContain(process.cwd());
  });
});

describe('the subject graphs', () => {
  const byPath = (p: string): ComfyWorkflow => ({
    '1': { class_type: 'SaveImage', inputs: { filename_prefix: p } },
  });

  it('are loaded when configured, and left out when not', () => {
    const workflows = workflowsFrom({ selfie: 'selfie.json' }, byPath);

    expect(workflows?.selfie['1'].inputs.filename_prefix).toContain(
      'selfie.json',
    );

    expect(workflows).not.toHaveProperty('realism');
  });

  it('are off with no selfie graph, whatever else is set', () => {
    expect(workflowsFrom({ realism: 'realism.json' }, byPath)).toBeNull();
    expect(workflowsFrom({}, byPath)).toBeNull();
  });

  it('refuse to boot on the universal graph alone: it is gone', () => {
    expect(() =>
      workflowsFrom(
        { universal: 'workflows/default_workflow_universal.json' },
        byPath,
      ),
    ).toThrow(/COMFY_WORKFLOW_PATH_SELFIE/);
  });

  it('ignore the universal graph beside a selfie graph', () => {
    const workflows = workflowsFrom(
      { universal: 'gone.json', selfie: 'selfie.json' },
      byPath,
    );
    expect(workflows?.selfie['1'].inputs.filename_prefix).toContain(
      'selfie.json',
    );
  });

  it('still fail closed on a path that does not work', () => {
    const load = (p: string) => {
      if (p.includes('realism')) throw new WorkflowError('no Positive Prompt');
      return GRAPH;
    };

    expect(() =>
      workflowsFrom({ selfie: 'selfie.json', realism: 'realism.json' }, load),
    ).toThrow(WorkflowError);
  });
});
