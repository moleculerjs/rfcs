# RFC 0003: Testing Helpers

- **Start Date:** 2020-02-01
- **Target Version:** 0.14
- **Reference Issues:** -
- **Original Issue:** [#3](https://github.com/moleculerjs/rfcs/issues/3)

## Summary

Add a `Testing` namespace to Moleculer that exposes three first-class utilities:

1. **`createBroker(options?, services?)`** — a test-oriented factory for `ServiceBroker` that wires up test middlewares automatically.
2. **`EventCatcher`** — a middleware that intercepts `emit`, `broadcast`, and `broadcastLocal`, records every call, and exposes assertion and async-wait helpers on `broker.test`.
3. **`MockingCalls`** — a middleware that intercepts `broker.call` / `ctx.call`, records every invocation, and allows per-action mock return values (including errors).

All three are exposed under `require("moleculer").Testing`.

## Motivation

Testing Moleculer services today requires substantial boilerplate:

- Manually constructing a `ServiceBroker` with `logger: false` in every test file.
- Stubbing dependent services by creating real stub services with no-op action handlers.
- Waiting for asynchronous events by hand-rolling `Promise` + `setTimeout` utilities.
- Verifying that an action was called with the right params by wrapping handlers in `jest.fn()` manually.

This boilerplate is copy-pasted across projects, is inconsistent between teams, and couples tests to internal broker APIs. A first-class testing surface makes test suites shorter, more readable, and more resilient to Moleculer internals changing.

## Detailed Design

### 1. `createBroker(options?, services?)`

A factory that returns a `ServiceBroker` pre-configured for tests:

- `logger: false` — suppresses noise in test output
- `test: true` — marks the broker as a test instance
- `EventCatcher` and `MockingCalls` registered as middlewares automatically
- Optionally accepts extra broker options (merged on top of test defaults)
- Optionally accepts an array of service schemas to load immediately

```js
const { createBroker } = require("moleculer").Testing;
```

**Default broker** — minimal test broker:

```js
describe("UserService", () => {
  const broker = createBroker();

  beforeAll(() => broker.start());
  afterAll(() => broker.stop());

  it("starts cleanly", () => {
    expect(broker).toBeDefined();
  });
});
```

**With custom broker options:**

```js
const broker = createBroker({
  nodeID: "test-node",
  metrics: { enabled: true },
  retryPolicy: { enabled: false },
});
```

**With inline mock services** — replaces real remote services in isolated unit tests:

```js
const postsListFn = jest.fn(async () => [{ id: 1 }, { id: 2 }]);

const broker = createBroker({}, [
  {
    name: "posts",
    actions: {
      list: postsListFn,
    },
  },
]);

it("calls posts.list", async () => {
  const res = await broker.call("posts.list", { limit: 2 });
  expect(res).toHaveLength(2);
  expect(postsListFn).toBeCalledTimes(1);
  const ctx = postsListFn.mock.calls[0][0];
  expect(ctx.params).toEqual({ limit: 2 });
});
```

### 2. `EventCatcher` middleware

Wraps `broker.emit`, `broker.broadcast`, and `broker.broadcastLocal`. Every call is appended to an internal log with the event name, params, and timestamp. Exposes the full surface via `broker.test`.

```js
const { EventCatcher } = require("moleculer").Testing;
```

`createBroker` registers `EventCatcher` automatically.

#### Synchronous assertions

```js
// Was the event emitted at least once?
broker.test.eventEmitted("posts.updated")                        // boolean

// How many times was it emitted?
broker.test.eventEmittedTimes("posts.updated")                   // number

// Was it ever emitted with these exact params (deep-equal)?
broker.test.eventEmittedWithParams("posts.updated", { id: 5 })  // boolean

// Was it ever emitted with params that satisfy a predicate?
broker.test.eventEmittedMatching("posts.updated", params =>
  params.id > 0 && params.status === "published"
)                                                                 // boolean
```

#### Async: `waitForEvent(eventName, options?)`

Returns a `Promise` that resolves with the event params when the event is first emitted. Rejects after `timeout` milliseconds (default `5000`) if the event is never seen.

```js
await broker.test.waitForEvent("posts.updated");

// With a timeout override:
await broker.test.waitForEvent("posts.updated", { timeout: 2000 });

// With a predicate — only resolves when params satisfy the function:
await broker.test.waitForEvent("posts.updated", {
  timeout: 2000,
  filter: params => params.id === 5,
});
```

#### Resetting state

Call `broker.test.clearEvents()` in `afterEach` to prevent event log bleed between tests:

```js
afterEach(() => broker.test.clearEvents());
```

#### Full example

```js
describe("CommentsService", () => {
  const broker = createBroker();

  broker.createService({
    name: "posts",
    events: {
      async "comments.added"(ctx) {
        // simulate async processing
        await new Promise(r => setTimeout(r, 200));
        ctx.emit("posts.updated", { postID: ctx.params.postID });
      },
    },
  });

  beforeAll(() => broker.start());
  afterAll(() => broker.stop());
  afterEach(() => broker.test.clearEvents());

  it("emits posts.updated when a comment is added", async () => {
    broker.emit("comments.added", { postID: 42 });

    const params = await broker.test.waitForEvent("posts.updated", {
      timeout: 3000,
      filter: p => p.postID === 42,
    });

    expect(params).toEqual({ postID: 42 });
    expect(broker.test.eventEmittedTimes("posts.updated")).toBe(1);
  });
});
```

### 3. `MockingCalls` middleware

Wraps `broker.call` and `ctx.call`. Every invocation is appended to an internal call log. Actions can be given mock return values (or rejection errors) that short-circuit real service dispatch.

```js
const { MockingCalls } = require("moleculer").Testing;
```

`createBroker` registers `MockingCalls` automatically.

#### Registering mocks

```js
// Return a static value:
broker.test.mockAction("users.get").returnValue({ id: 5, name: "Alice" });

// Match params before returning (only mocks calls where params deep-equal the given object):
broker.test
  .mockAction("users.get")
  .withParams({ id: 5 })
  .returnValue({ id: 5, name: "Alice" });

// Include metadata matching:
broker.test
  .mockAction("users.get")
  .withParams({ id: 5 })
  .withMeta({ requestID: "abc" })
  .returnValue({ id: 5, name: "Alice" });

// Mock a rejection (tests error-handling paths):
broker.test.mockAction("users.get").rejectWith(new Error("User not found"));

// Use a function for dynamic return values:
broker.test.mockAction("users.get").returnWith(ctx => ({
  id: ctx.params.id,
  name: `User #${ctx.params.id}`,
}));
```

#### Call assertions

```js
// Was the action called at least once?
broker.test.actionCalled("users.get")                         // boolean

// How many times?
broker.test.actionCalledTimes("users.get")                    // number

// Was it ever called with these exact params?
broker.test.actionCalledWithParams("users.get", { id: 5 })   // boolean

// Was it ever called with params matching a predicate?
broker.test.actionCalledMatching("users.get", p => p.id > 0) // boolean
```

#### Resetting state

```js
afterEach(() => broker.test.clearActions());
```

#### Full example

```js
describe("PostsService — get action", () => {
  const broker = createBroker();

  broker.createService({
    name: "posts",
    actions: {
      async get(ctx) {
        const post = { id: ctx.params.id, title: "Hello", authorID: 5 };
        post.author = await ctx.call("users.get", { id: post.authorID });
        return post;
      },
    },
  });

  beforeAll(() => broker.start());
  afterAll(() => broker.stop());
  afterEach(() => broker.test.clearActions());

  it("hydrates author from users service", async () => {
    broker.test
      .mockAction("users.get")
      .withParams({ id: 5 })
      .returnValue({ id: 5, name: "Alice", email: "alice@example.com" });

    const post = await broker.call("posts.get", { id: 1 });

    expect(post.author).toEqual({ id: 5, name: "Alice", email: "alice@example.com" });
    expect(broker.test.actionCalled("users.get")).toBe(true);
    expect(broker.test.actionCalledTimes("users.get")).toBe(1);
    expect(broker.test.actionCalledWithParams("users.get", { id: 5 })).toBe(true);
  });

  it("propagates rejection from users service", async () => {
    broker.test.mockAction("users.get").rejectWith(new Error("User not found"));

    await expect(broker.call("posts.get", { id: 1 })).rejects.toThrow("User not found");
  });
});
```

### TypeScript Types

```ts
interface MockBuilder {
  withParams(params: Record<string, unknown>): this;
  withMeta(meta: Record<string, unknown>): this;
  returnValue(value: unknown): this;
  returnWith(fn: (ctx: Context) => unknown): this;
  rejectWith(error: Error): this;
}

interface TestInterface {
  // Events
  eventEmitted(name: string): boolean;
  eventEmittedTimes(name: string): number;
  eventEmittedWithParams(name: string, params: Record<string, unknown>): boolean;
  eventEmittedMatching(name: string, predicate: (params: unknown) => boolean): boolean;
  waitForEvent(
    name: string,
    options?: { timeout?: number; filter?: (params: unknown) => boolean }
  ): Promise<unknown>;
  clearEvents(): void;

  // Actions
  mockAction(name: string): MockBuilder;
  actionCalled(name: string): boolean;
  actionCalledTimes(name: string): number;
  actionCalledWithParams(name: string, params: Record<string, unknown>): boolean;
  actionCalledMatching(name: string, predicate: (params: unknown) => boolean): boolean;
  clearActions(): void;
}

// Augment ServiceBroker
declare module "moleculer" {
  interface ServiceBroker {
    test: TestInterface;
  }

  namespace Testing {
    function createBroker(
      options?: BrokerOptions,
      services?: ServiceSchema[]
    ): ServiceBroker;

    const EventCatcher: Middleware;
    const MockingCalls: Middleware;
  }
}
```

## Drawbacks

- Adds a test-only surface to the core package. Teams that use external test utilities (e.g., `@moleculer/jest-helpers` if it existed) would have a duplicate API to navigate.
- `broker.test` is injected by middleware — if a test creates a broker without `createBroker` and forgets to add the middlewares, `broker.test` will be `undefined` and produce confusing runtime errors.
- Keeping `TestInterface` in sync with broker internals adds maintenance cost to every refactor of `call`, `emit`, or `broadcast`.

## Alternatives

- **Userland package** — publish `moleculer-testing` as a separate npm package. Keeps the core lean, but fragmentation means tests across the ecosystem use different utilities.
- **Mock the broker entirely** — tools like `jest.mock` can stub the broker, but this couples tests to the implementation of the broker itself.
- **Class extension** — subclass `ServiceBroker` into a `TestBroker`. This is cleaner for TypeScript but harder to compose with existing broker creation patterns.

## Adoption Strategy

This proposal is purely additive. Existing test suites continue to work unchanged. Teams can migrate incrementally: replace manual broker setup with `createBroker`, then swap hand-rolled event waits for `waitForEvent`, then replace jest spy wrappers with `mockAction`.

A companion migration guide / codemod can be published alongside the first release.

## Unresolved Questions — Resolved

The following questions were raised during initial discussion. This RFC takes a position on each:

| Question | Decision |
|---|---|
| Should `waitForEvent` support timeouts? | **Yes** — default 5 000 ms, configurable per call via `{ timeout }`. |
| Should `waitForEvent` support param predicates? | **Yes** — via `{ filter: params => boolean }`. Enables waiting for a specific variant of a recurring event. |
| Should mocked actions support rejections? | **Yes** — `.rejectWith(error)` on the `MockBuilder`. This is essential for testing error-handling code paths. |
| Should recorded events/calls include timestamps and caller metadata? | **Optional, behind a flag.** `createBroker({ testVerbose: true })` enables a richer log; default log stays lean to keep assertions simple. |
