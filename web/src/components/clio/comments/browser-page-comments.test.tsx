import { describe, expect, it } from 'vitest';
import { frameRect } from '../browser-live-input';

describe('a region drawn over the live view', () => {
  const viewport = { width: 1280, height: 800 };

  it('is a rectangle of the page view when the frame fills the view', () => {
    const box = { left: 0, top: 0, width: 640, height: 400 };
    expect(frameRect([0.25, 0.25, 0.5, 0.5], box, viewport)).toEqual([0.25, 0.25, 0.5, 0.5]);
  });

  it('leaves out the letterbox around the frame (a phone)', () => {
    // The frame is 390 x 243.75, centred in a 390 x 600 box: 178.125 px above and below.
    const box = { left: 0, top: 0, width: 390, height: 600 };
    const rect = frameRect([0, 0, 1, 1], box, viewport);
    expect(rect).toEqual([0, 0, 1, 1]);
    expect(frameRect([0, 0, 1, 0.2], box, viewport)).toBeNull(); // only the letterbox
  });
});
