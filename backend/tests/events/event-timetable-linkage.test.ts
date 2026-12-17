import assert from 'node:assert/strict';
import test from 'node:test';

import { Event } from '../../src/models/Event';

test('Event schema exposes optional timetable linkage fields', () => {
  assert.ok(Event.schema.path('timetableId'));
  assert.ok(Event.schema.path('timetableEntryId'));
  assert.ok(Event.schema.path('timetableOccurrenceKey'));
});

test('timetable occurrence key has a partial unique index', () => {
  const indexes = Event.schema.indexes() as Array<[
    Record<string, number>,
    {
      unique?: boolean;
      partialFilterExpression?: Record<string, unknown>;
    }
  ]>;

  const occurrenceIndex = indexes.find(([keys, options]) =>
    Object.keys(keys).length === 1 &&
    keys.timetableOccurrenceKey === 1 &&
    options.unique === true
  );

  assert.ok(occurrenceIndex, 'Expected a unique timetable occurrence index');
  assert.deepEqual(
    occurrenceIndex[1].partialFilterExpression,
    { timetableOccurrenceKey: { $type: 'string' } }
  );
});
