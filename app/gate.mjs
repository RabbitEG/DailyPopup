import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readJson, writeJson } from './storage.mjs';
import { businessDate } from './time.mjs';

export class DailyGate {
  constructor(directory, clock = () => new Date()) {
    this.file = path.join(directory, 'display-state.json');
    this.clock = clock;
    this.queue = Promise.resolve();
  }

  exclusive(operation) {
    const next = this.queue.then(operation);
    this.queue = next.catch(() => {});
    return next;
  }

  async state() { return await readJson(this.file, {}) ?? {}; }

  async claim() {
    return this.exclusive(async () => {
      const now = this.clock();
      const day = businessDate(now);
      const state = await this.state();
      if (state.shownDays?.includes(day)) return { opened: false, reason: 'already-shown', day };
      if (state.pending?.day === day && now.getTime() - Date.parse(state.pending.at) < 120000) {
        return { opened: false, reason: 'already-opening', day };
      }
      const pending = { day, token: randomBytes(24).toString('hex'), at: now.toISOString() };
      await writeJson(this.file, { ...state, pending });
      return { opened: true, day, token: pending.token };
    });
  }

  async acknowledge(token) {
    return this.exclusive(async () => {
      const state = await this.state();
      if (!token || state.pending?.token !== token) return false;
      const now = this.clock();
      const day = businessDate(now);
      if (state.pending.day !== day) return false;
      const shownDays = [...new Set([...(state.shownDays ?? []), day])].sort().slice(-400);
      await writeJson(this.file, { shownDays, lastShownDay: day, lastShownAt: now.toISOString(), pending: null });
      return true;
    });
  }

  async release(token) {
    return this.exclusive(async () => {
      const state = await this.state();
      if (state.pending?.token === token) await writeJson(this.file, { ...state, pending: null });
    });
  }
}
