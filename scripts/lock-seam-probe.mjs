import { afterEach, beforeEach } from 'node:test';
import { CopyJobStore } from '../src/poster/jobs.js';
import { ImageJobStore } from '../src/poster/imagejobs.js';

let copy = 0;
let image = 0;

const origCopy = CopyJobStore.prototype.submit;
CopyJobStore.prototype.submit = function (...args) {
  copy += 1;
  return origCopy.apply(this, args);
};

const origImage = ImageJobStore.prototype.submit;
ImageJobStore.prototype.submit = function (...args) {
  image += 1;
  return origImage.apply(this, args);
};

const stack = [];
beforeEach(() => {
  stack.push({ copy, image });
});
afterEach((t) => {
  const snap = stack.pop() ?? { copy: 0, image: 0 };
  const payload = Buffer.from(
    JSON.stringify({ name: t.name, copy: copy - snap.copy, image: image - snap.image }),
  ).toString('base64');
  process.stderr.write(`LOCK_SEAM_B64 ${payload}\n`);
});
