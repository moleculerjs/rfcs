![Moleculer logo](http://moleculer.services/images/banner.png)

# Request-For-Comments

RFCs are in the [Issues](https://github.com/moleculerjs/rfcs/issues)

# Contact

Copyright (c) 2016-2019 MoleculerJS

[![@moleculerjs](https://img.shields.io/badge/github-moleculerjs-green.svg)](https://github.com/moleculerjs) [![@MoleculerJS](https://img.shields.io/badge/twitter-MoleculerJS-blue.svg)](https://twitter.com/MoleculerJS)

# Moleculer Testing Utilities

A set of utilities to make testing Moleculer services easier. This package provides tools for:

- Creating test brokers with mock services
- Tracking and asserting events
- Mocking action calls
- Waiting for events

## Installation

```bash
npm install --save-dev moleculer-testing
```

## Usage

### Creating a Test Broker

```javascript
const { createBroker } = require("moleculer-testing");

describe("My Service", () => {
  let broker;

  beforeEach(() => {
    broker = createBroker({
      nodeID: "test-node",
    });
  });

  afterEach(async () => {
    await broker.stop();
  });

  it("should do something", async () => {
    await broker.start();
    // Your test code here
  });
});
```

### Mocking Services

```javascript
const { createBroker } = require("moleculer-testing");

const mockService = {
  name: "users",
  actions: {
    get: jest.fn(async (ctx) => ({ id: ctx.params.id, name: "John" })),
  },
};

const broker = createBroker({}, [mockService]);
```

### Testing Events

```javascript
const { createBroker } = require("moleculer-testing");

describe("Event Testing", () => {
  let broker;

  beforeEach(() => {
    broker = createBroker();
  });

  it("should track events", async () => {
    await broker.start();

    broker.emit("test.event", { data: "test" });

    expect(broker.test.eventEmitted("test.event")).toBe(true);
    expect(broker.test.eventEmittedTimes("test.event")).toBe(1);
    expect(
      broker.test.eventEmittedWithParams("test.event", { data: "test" })
    ).toBe(true);
  });

  it("should wait for events", async () => {
    await broker.start();

    setTimeout(() => {
      broker.emit("delayed.event", { data: "delayed" });
    }, 100);

    await broker.test.waitForEvent("delayed.event");
  });
});
```

### Mocking Action Calls

```javascript
const { createBroker } = require("moleculer-testing");

describe("Action Mocking", () => {
  let broker;

  beforeEach(() => {
    broker = createBroker();
  });

  it("should mock action calls", async () => {
    await broker.start();

    broker.test
      .mockAction("users.get")
      .withParams({ id: 5 })
      .returnValue({ id: 5, name: "John" });

    const result = await broker.call("users.get", { id: 5 });

    expect(result).toEqual({ id: 5, name: "John" });
    expect(broker.test.actionCalled("users.get")).toBe(true);
    expect(broker.test.actionCalledTimes("users.get")).toBe(1);
    expect(broker.test.actionCalledWithParams("users.get", { id: 5 })).toBe(
      true
    );
  });
});
```

## API Reference

### createBroker(options = {}, mockServices = [])

Creates a new ServiceBroker instance configured for testing.

- `options`: Broker options (merged with default test options)
- `mockServices`: Array of service definitions to register

### Event Testing Methods

- `broker.test.eventEmitted(eventName, where?)`: Check if an event was emitted
  - `where` can be "emit", "broadcast", or "broadcastLocal"
- `broker.test.eventEmittedTimes(eventName, where?)`: Get the number of times an event was emitted
- `broker.test.eventEmittedWithParams(eventName, params, where?, partial?)`: Check if an event was emitted with specific parameters
  - Set `partial=true` for partial parameter matching
- `broker.test.waitForEvent(eventName, predicateOrTimeout?, timeout?)`: Wait for an event to be emitted
  - Can accept a predicate function for filtering
  - Default timeout is 5000ms
- `broker.test.clearEvents()`: Clear all tracked events

### Action Mocking Methods

- `broker.test.mockAction(actionName)`: Create a mock for an action
  - `.withParams(params)`: Set expected parameters
  - `.withMeta(meta)`: Set expected metadata
  - `.returnValue(value)`: Set static return value
  - `.returnUsing(fn)`: Set dynamic return value (function)
  - `.throwError(error)`: Throw an error
  - `.delay(ms)`: Add delay before returning
  - `.times(n)`: Limit number of times the mock applies
- `broker.test.actionCalled(actionName)`: Check if an action was called
- `broker.test.actionCalledTimes(actionName)`: Get the number of times an action was called
- `broker.test.actionCalledWithParams(actionName, params, partial?)`: Check if an action was called with specific parameters
- `broker.test.getActionCalls(actionName)`: Get all calls to an action
- `broker.test.clearActions()`: Clear all tracked actions and mocks
