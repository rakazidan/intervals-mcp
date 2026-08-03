import assert from 'node:assert';
import { IntervalsClient } from './intervalsClient.js';

console.log('Running ponytail runnable self-check for intervals-mcp...');

// 1. Check formatPace
assert.strictEqual(IntervalsClient.formatPace(3.33333), '5:00 /km', 'Pace for 3.33 m/s should be 5:00 /km');
assert.strictEqual(IntervalsClient.formatPace(2.77778), '6:00 /km', 'Pace for 2.78 m/s should be 6:00 /km');
assert.strictEqual(IntervalsClient.formatPace(0), 'N/A', 'Pace for 0 m/s should be N/A');

// 2. Check formatDuration
assert.strictEqual(IntervalsClient.formatDuration(3665), '1:01:05', '3665s should be 1:01:05');
assert.strictEqual(IntervalsClient.formatDuration(305), '5:05', '305s should be 5:05');
assert.strictEqual(IntervalsClient.formatDuration(0), '00:00', '0s should be 00:00');

// 3. Client constructor assertion
assert.throws(
  () => new IntervalsClient({ apiKey: '' }),
  /INTERVALS_API_KEY is required/,
  'Client should throw if API key missing'
);

console.log('✅ All self-checks passed successfully!');
