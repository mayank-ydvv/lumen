import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import course from '../dev/course.json';
import { Picture } from './Picture';

it('has every drawing the course asks for', () => {
  const names = new Set(course.lessons.flatMap((l) => l.steps.map((s) => s.picture)));
  names.delete(null);
  expect(names.size).toBeGreaterThan(0);
  for (const name of names) {
    const { unmount } = render(<Picture name={name ?? ''} />);
    expect(screen.getByRole('img'), String(name)).toHaveAccessibleName();
    unmount();
  }
});
