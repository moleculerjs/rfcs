"use strict";

const { ServiceBroker } = require("moleculer");

// Minimal deep equality without external deps. Handles primitives, arrays, plain objects, Date, RegExp.
function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;

  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp && b instanceof RegExp) return a.toString() === b.toString();

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (typeof a === "object") {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!deepEqual(a[key], b[key])) return false;
    }
    return true;
  }

  return false;
}

// Partial match helper: true if all props in subset exist (deeply) in obj
function deepIncludes(obj, subset) {
  if (subset == null) return true;
  if (obj == null) return false;
  if (typeof subset !== "object") return obj === subset;
  if (Array.isArray(subset)) {
    if (!Array.isArray(obj) || subset.length > obj.length) return false;
    for (let i = 0; i < subset.length; i++) {
      if (!deepEqual(obj[i], subset[i])) return false;
    }
    return true;
  }
  for (const key of Object.keys(subset)) {
    if (!deepIncludes(obj[key], subset[key])) return false;
  }
  return true;
}

class EventCatcher {
  constructor() {
    this._events = [];
    this._waiters = new Map(); // eventName -> Set of resolvers
  }

  created(broker) {
    const registerEmit = (methodName) => {
      const original = broker[methodName].bind(broker);
      broker[methodName] = (eventName, payload, opts) => {
        this._record(eventName, payload, methodName, opts);
        return original(eventName, payload, opts);
      };
    };

    registerEmit("emit");
    registerEmit("broadcast");
    registerEmit("broadcastLocal");

    // Attach testing API surface
    const api = broker.test || (broker.test = {});
    api.events = this._events;
    api.eventEmitted = (eventName, where = undefined) => {
      return this._events.some((e) => e.name === eventName && (!where || e.via === where));
    };
    api.eventEmittedTimes = (eventName, where = undefined) => {
      return this._events.filter((e) => e.name === eventName && (!where || e.via === where)).length;
    };
    api.eventEmittedWithParams = (eventName, params, where = undefined, partial = false) => {
      return this._events.some(
        (e) => e.name === eventName && (!where || e.via === where) && (partial ? deepIncludes(e.payload, params) : deepEqual(e.payload, params))
      );
    };
    api.clearEvents = () => {
      this._events.length = 0;
    };
    api.waitForEvent = (eventName, predicateOrTimeout, maybeTimeout) => {
      const predicate = typeof predicateOrTimeout === "function" ? predicateOrTimeout : undefined;
      const timeout = typeof predicateOrTimeout === "number" ? predicateOrTimeout : typeof maybeTimeout === "number" ? maybeTimeout : 5000;

      // Synchronous fast-path if already recorded
      for (const e of this._events) {
        if (e.name === eventName && (!predicate || predicate(e.payload, e))) return Promise.resolve(e);
      }

      return new Promise((resolve, reject) => {
        const { timeoutId, cleanup } = this._setupWait(eventName, resolve, predicate);
        const toId = setTimeout(() => {
          cleanup();
          reject(new Error(`Timeout waiting for event "${eventName}"`));
        }, timeout);
        // Replace timeout with combined disposer
        const originalCleanup = cleanup;
        const newCleanup = () => {
          clearTimeout(toId);
          originalCleanup();
        };
        // save combined cleanup
        this._cleanupRef = newCleanup;
      });
    };
  }

  _record(name, payload, via, opts) {
    const entry = { name, payload, via, opts, ts: Date.now() };
    this._events.push(entry);
    const waiters = this._waiters.get(name);
    if (waiters && waiters.size) {
      for (const waiter of Array.from(waiters)) {
        if (!waiter.predicate || waiter.predicate(payload, entry)) {
          waiters.delete(waiter);
          waiter.resolve(entry);
        }
      }
    }
  }

  _setupWait(eventName, resolve, predicate) {
    let set = this._waiters.get(eventName);
    if (!set) {
      set = new Set();
      this._waiters.set(eventName, set);
    }
    const waiter = { resolve, predicate };
    set.add(waiter);
    const cleanup = () => set.delete(waiter);
    return { timeoutId: null, cleanup };
  }
}

class MockingCalls {
  constructor() {
    this._calls = [];
    this._mocks = new Map(); // actionName -> array of mock rules
  }

  created(broker) {
    const originalCall = broker.call.bind(broker);
    broker.call = async (actionName, params, opts) => {
      const callEntry = { actionName, params, opts: opts || {}, ts: Date.now() };
      this._calls.push(callEntry);

      const rule = this._matchRule(actionName, params, opts);
      if (rule) {
        if (rule.delayMs) await new Promise((r) => setTimeout(r, rule.delayMs));
        if (rule.error) throw rule.error;
        return typeof rule.value === "function" ? rule.value({ actionName, params, opts }) : rule.value;
      }

      return originalCall(actionName, params, opts);
    };

    const api = broker.test || (broker.test = {});
    api.calls = this._calls;
    api.mockAction = (actionName) => this._createRuleBuilder(actionName);
    api.actionCalled = (actionName) => this._calls.some((c) => c.actionName === actionName);
    api.actionCalledTimes = (actionName) => this._calls.filter((c) => c.actionName === actionName).length;
    api.actionCalledWithParams = (actionName, params, partial = false) =>
      this._calls.some((c) => c.actionName === actionName && (partial ? deepIncludes(c.params, params) : deepEqual(c.params, params)));
    api.getActionCalls = (actionName) => this._calls.filter((c) => c.actionName === actionName).slice();
    api.clearActions = () => {
      this._calls.length = 0;
      this._mocks.clear();
    };
  }

  _createRuleBuilder(actionName) {
    const rule = {
      params: undefined,
      meta: undefined,
      value: undefined,
      error: undefined,
      delayMs: 0,
      timesLeft: Infinity,
    };

    const ensureList = () => {
      if (!this._mocks.has(actionName)) this._mocks.set(actionName, []);
      this._mocks.get(actionName).push(rule);
      return builder; // chainable
    };

    const builder = {
      withParams: (params) => {
        rule.params = params;
        return builder;
      },
      withMeta: (meta) => {
        rule.meta = meta;
        return builder;
      },
      returnValue: (value) => {
        rule.value = value;
        return ensureList();
      },
      returnUsing: (fn) => {
        rule.value = fn;
        return ensureList();
      },
      throwError: (err) => {
        rule.error = err instanceof Error ? err : new Error(String(err));
        return ensureList();
      },
      delay: (ms) => {
        rule.delayMs = ms;
        return builder;
      },
      times: (n) => {
        rule.timesLeft = Number.isFinite(n) && n >= 0 ? n : rule.timesLeft;
        return builder;
      },
    };

    return builder;
  }

  _matchRule(actionName, params, opts) {
    const list = this._mocks.get(actionName);
    if (!list || list.length === 0) return null;
    for (const rule of list) {
      const paramsOk = rule.params === undefined || deepEqual(params, rule.params);
      const metaOk = rule.meta === undefined || deepEqual((opts && opts.meta) || {}, rule.meta);
      if (paramsOk && metaOk && rule.timesLeft > 0) {
        if (Number.isFinite(rule.timesLeft)) rule.timesLeft -= 1;
        return rule;
      }
    }
    return null;
  }
}

function createBroker(options = {}, mockServices = []) {
  const eventCatcher = new EventCatcher();
  const mockingCalls = new MockingCalls();

  const broker = new ServiceBroker({
    logger: false,
    test: true,
    middlewares: [eventCatcher, mockingCalls],
    ...options,
  });

  // Ensure test surface exists before middlewares attach
  if (!broker.test) broker.test = {};

  for (const svc of mockServices) broker.createService(svc);

  // Moleculer will invoke middleware lifecycle automatically after broker creation.
  return broker;
}

module.exports = {
  createBroker,
  EventCatcher,
  MockingCalls,
  Testing: { createBroker, EventCatcher, MockingCalls },
};


