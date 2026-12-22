import { expect, it } from 'vitest';
import { undeclared } from './slots';

it('finds slots that have no blank yet, once each', () => {
  const workflow = {
    name: 'w',
    description: '',
    params: [{ name: 'tag', default: '', description: '', raw: false }],
    steps: [
      { command: "git tag {{tag}} {{ note }} && echo '{{.Names}}'", description: '' },
      { command: 'echo {{note}} {{to}}', description: '' },
    ],
  };
  expect(undeclared(workflow)).toEqual(['note', 'to']);
});
