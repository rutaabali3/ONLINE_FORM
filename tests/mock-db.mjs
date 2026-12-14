import { getTableName } from 'drizzle-orm';

const COLUMN_TO_PROP = {
  id: 'id',
  name: 'name',
  shirt_number: 'shirtNumber',
  size: 'size',
  paid: 'paid',
  created_at: 'createdAt',
  updated_at: 'updatedAt',
  submissions_open: 'submissionsOpen',
};

function extractEqCondition(cond) {
  if (!cond || !Array.isArray(cond.queryChunks)) return null;
  let colName = null;
  let hasValue = false;
  let value;
  for (const chunk of cond.queryChunks) {
    if (chunk && typeof chunk.name === 'string' && !colName) {
      colName = COLUMN_TO_PROP[chunk.name] ?? chunk.name;
    } else if (chunk && chunk.constructor?.name === 'Param') {
      hasValue = true;
      value = chunk.value;
    }
  }
  return colName && hasValue ? { prop: colName, value } : null;
}

function projectRow(row, fields) {
  if (!fields) return { ...row };
  const out = {};
  for (const [key, col] of Object.entries(fields)) {
    const prop = (col && COLUMN_TO_PROP[col.name]) ?? key;
    out[key] = row[prop];
  }
  return out;
}

export function createMockDb(initial = {}) {
  const state = {
    orders: (initial.orders ?? []).map((o) => ({
      paid: false,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      ...o,
    })),
    submissionsOpen: initial.submissionsOpen ?? true,
    nextId: initial.nextId ?? 100,
    /** @type {Error | null} */
    failNextWith: null,
    executeHandler: initial.executeHandler ?? null,
    queries: [],
  };

  function maybeThrowFault() {
    if (state.failNextWith) {
      const err = state.failNextWith;
      state.failNextWith = null;
      throw err;
    }
  }

  function getRowsForTable(table) {
    const name = getTableName(table);
    if (name === 'shirt_orders') return state.orders;
    if (name === 'roster_settings') {
      return [{ id: 1, submissionsOpen: state.submissionsOpen, updatedAt: new Date() }];
    }
    throw new Error(`Unsupported mock table: ${name}`);
  }

  function makeThenable(resolver) {
    return {
      then(onFulfilled, onRejected) {
        return Promise.resolve().then(resolver).then(onFulfilled, onRejected);
      },
      catch(onRejected) {
        return Promise.resolve().then(resolver).catch(onRejected);
      },
    };
  }

  const db = {
    state,

    select(fields) {
      let targetTable = null;
      let whereCond = null;
      let limitCount = null;
      let hasOrderBy = false;

      const run = () => {
        maybeThrowFault();
        state.queries.push({ op: 'select', table: getTableName(targetTable) });
        let rows = getRowsForTable(targetTable);
        if (whereCond) {
          const eqCond = extractEqCondition(whereCond);
          if (eqCond) {
            rows = rows.filter((r) => r[eqCond.prop] === eqCond.value);
          }
        }
        if (hasOrderBy && getTableName(targetTable) === 'shirt_orders') {
          rows = rows.slice().sort((a, b) => a.shirtNumber - b.shirtNumber || a.id - b.id);
        }
        if (typeof limitCount === 'number') {
          rows = rows.slice(0, limitCount);
        }
        return rows.map((r) => projectRow(r, fields));
      };

      const chain = {
        from(table) {
          targetTable = table;
          return chain;
        },
        where(cond) {
          whereCond = cond;
          return chain;
        },
        orderBy() {
          hasOrderBy = true;
          return chain;
        },
        limit(n) {
          limitCount = n;
          return chain;
        },
        ...makeThenable(run),
      };
      return chain;
    },

    insert(table) {
      let valuesPayload = null;
      let conflictSet = null;
      let returningFields = null;

      const run = () => {
        maybeThrowFault();
        const tableName = getTableName(table);
        state.queries.push({ op: 'insert', table: tableName, values: valuesPayload });

        if (tableName === 'roster_settings') {
          const nextOpen =
            conflictSet?.submissionsOpen ?? valuesPayload?.submissionsOpen ?? state.submissionsOpen;
          state.submissionsOpen = Boolean(nextOpen);
          const row = { id: 1, submissionsOpen: state.submissionsOpen, updatedAt: new Date() };
          return returningFields ? [projectRow(row, returningFields)] : [row];
        }

        if (tableName === 'shirt_orders') {
          const dup = state.orders.find((o) => o.shirtNumber === valuesPayload.shirtNumber);
          if (dup) {
            const err = new Error('duplicate key value violates unique constraint');
            err.code = '23505';
            throw err;
          }
          const now = new Date();
          const row = {
            id: state.nextId++,
            name: valuesPayload.name,
            shirtNumber: valuesPayload.shirtNumber,
            size: valuesPayload.size,
            paid: Boolean(valuesPayload.paid ?? false),
            createdAt: now,
            updatedAt: now,
          };
          state.orders.push(row);
          return returningFields ? [projectRow(row, returningFields)] : [row];
        }
        throw new Error(`Unsupported mock insert table: ${tableName}`);
      };

      const chain = {
        values(payload) {
          valuesPayload = payload;
          return chain;
        },
        onConflictDoUpdate(opts) {
          conflictSet = opts?.set ?? null;
          return chain;
        },
        returning(fields) {
          returningFields = fields;
          return chain;
        },
        ...makeThenable(run),
      };
      return chain;
    },

    update(table) {
      let setPayload = null;
      let whereCond = null;
      let returningFields = null;

      const run = () => {
        maybeThrowFault();
        const tableName = getTableName(table);
        state.queries.push({ op: 'update', table: tableName, set: setPayload });
        if (tableName !== 'shirt_orders') {
          throw new Error(`Unsupported mock update table: ${tableName}`);
        }
        const eqCond = extractEqCondition(whereCond);
        const idx = eqCond
          ? state.orders.findIndex((r) => r[eqCond.prop] === eqCond.value)
          : -1;
        if (idx === -1) return [];

        const current = state.orders[idx];
        if (
          setPayload.shirtNumber !== undefined &&
          state.orders.some((o, i) => i !== idx && o.shirtNumber === setPayload.shirtNumber)
        ) {
          const err = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          throw err;
        }
        const updated = { ...current, ...setPayload };
        state.orders[idx] = updated;
        return returningFields ? [projectRow(updated, returningFields)] : [updated];
      };

      const chain = {
        set(payload) {
          setPayload = payload;
          return chain;
        },
        where(cond) {
          whereCond = cond;
          return chain;
        },
        returning(fields) {
          returningFields = fields;
          return chain;
        },
        ...makeThenable(run),
      };
      return chain;
    },

    delete(table) {
      let whereCond = null;
      let returningFields = null;

      const run = () => {
        maybeThrowFault();
        const tableName = getTableName(table);
        state.queries.push({ op: 'delete', table: tableName });
        if (tableName !== 'shirt_orders') {
          throw new Error(`Unsupported mock delete table: ${tableName}`);
        }
        const eqCond = extractEqCondition(whereCond);
        const idx = eqCond
          ? state.orders.findIndex((r) => r[eqCond.prop] === eqCond.value)
          : -1;
        if (idx === -1) return [];
        const [removed] = state.orders.splice(idx, 1);
        return returningFields ? [projectRow(removed, returningFields)] : [removed];
      };

      const chain = {
        where(cond) {
          whereCond = cond;
          return chain;
        },
        returning(fields) {
          returningFields = fields;
          return chain;
        },
        ...makeThenable(run),
      };
      return chain;
    },

    async execute(query) {
      maybeThrowFault();
      state.queries.push({ op: 'execute', query });
      if (state.executeHandler) {
        return state.executeHandler(query, state);
      }
      // Default atomic conditional insert emulation when `sql` template inserts into shirt_orders
      const params = [];
      if (Array.isArray(query?.queryChunks)) {
        for (const c of query.queryChunks) {
          if (c && typeof c === 'object' && c.constructor?.name === 'Param') {
            params.push(c.value);
          } else if (c && typeof c === 'object' && c.constructor?.name === 'StringChunk') {
            continue;
          } else if (c !== undefined) {
            params.push(c);
          }
        }
      }
      if (!state.submissionsOpen) {
        return { rows: [] };
      }
      if (params.length >= 3) {
        const [name, shirtNumber, size] = params;
        const dup = state.orders.find((o) => o.shirtNumber === shirtNumber);
        if (dup) {
          const err = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          throw err;
        }
        const now = new Date();
        const row = {
          id: state.nextId++,
          name,
          shirtNumber,
          size,
          paid: false,
          createdAt: now,
          updatedAt: now,
        };
        state.orders.push(row);
        return {
          rows: [
            {
              id: row.id,
              name: row.name,
              shirt_number: row.shirtNumber,
              shirtNumber: row.shirtNumber,
              size: row.size,
              created_at: row.createdAt,
              createdAt: row.createdAt,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };

  return db;
}
