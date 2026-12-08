import { checkWorkflow, readWorkflow } from './workflow.loader';
import { ComfyWorkflow, SLOT, WorkflowError } from './workflow';

const GOOD: ComfyWorkflow = {
  '3': {
    class_type: 'KSampler',
    inputs: { seed: 0, steps: 24 },
    _meta: { title: 'Sampler' },
  },
  '6': {
    class_type: 'CLIPTextEncode',
    inputs: { text: '' },
    _meta: { title: 'Positive Prompt' },
  },
  '10': {
    class_type: 'LoraLoader',
    inputs: { lora_name: '', strength_model: 1 },
    _meta: { title: 'CharacterLora' },
  },
};

describe('reading an exported graph', () => {
  it('takes an API-format export', () => {
    expect(Object.keys(readWorkflow(JSON.stringify(GOOD)))).toHaveLength(3);
  });

  it('names the editor format, which is the likely mistake', () => {
    const editorFormat = JSON.stringify({ nodes: [], links: [], version: 0.4 });

    expect(() => readWorkflow(editorFormat)).toThrow(/Save \(API format\)/);
  });

  it('refuses something that is not a graph', () => {
    for (const bad of [
      '',
      'not json',
      '[]',
      '"a string"',
      '42',
      'null',
      '{}',
    ]) {
      expect(() => readWorkflow(bad)).toThrow(WorkflowError);
    }
  });

  it('refuses a node with nothing in it', () => {
    const missingClass = JSON.stringify({ '1': { inputs: {} } });

    expect(() => readWorkflow(missingClass)).toThrow(
      /not an API-format export/,
    );
  });
});

describe('checking a graph before anything depends on it', () => {
  it('passes a graph with the slots it needs', () => {
    expect(checkWorkflow(GOOD)).toEqual([]);
  });

  it('reports a missing prompt node', () => {
    const rest = { ...GOOD };
    delete rest['6'];

    expect(checkWorkflow(rest).map((p) => p.slot)).toContain(SLOT.positive);
  });

  it('reports a missing LoRA node', () => {
    const rest = { ...GOOD };
    delete rest['10'];

    expect(checkWorkflow(rest).map((p) => p.slot)).toContain(SLOT.lora);
  });

  it('warns about a graph that would make the same picture forever', () => {
    const rest = { ...GOOD };
    delete rest['3'];

    expect(checkWorkflow(rest).map((p) => p.slot)).toContain(SLOT.sampler);
  });

  it('reports everything at once, not the first thing', () => {
    const bare: ComfyWorkflow = {
      '1': { class_type: 'SaveImage', inputs: {} },
    };

    expect(checkWorkflow(bare).length).toBeGreaterThan(1);
  });
});
