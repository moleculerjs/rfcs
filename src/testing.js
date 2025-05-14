const { ServiceBroker } = require("moleculer");

class EventCatcher {
  constructor() {
    this.events = [];
  }

  created(broker) {
    // Wrap emit methods
    const originalEmit = broker.emit;
    broker.emit = (eventName, payload) => {
      this.events.push({ eventName, payload, type: "emit" });
      return originalEmit.call(broker, eventName, payload);
    };

    const originalBroadcast = broker.broadcast;
    broker.broadcast = (eventName, payload) => {
      this.events.push({ eventName, payload, type: "broadcast" });
      return originalBroadcast.call(broker, eventName, payload);
    };

    const originalBroadcastLocal = broker.broadcastLocal;
    broker.broadcastLocal = (eventName, payload) => {
      this.events.push({ eventName, payload, type: "broadcastLocal" });
      return originalBroadcastLocal.call(broker, eventName, payload);
    };

    // Add test methods to broker
    Object.assign(broker.test, {
      events: this.events,
      eventEmitted: (eventName) => {
        return this.events.some((e) => e.eventName === eventName);
      },
      eventEmittedTimes: (eventName) => {
        return this.events.filter((e) => e.eventName === eventName).length;
      },
      eventEmittedWithParams: (eventName, params) => {
        return this.events.some(
          (e) =>
            e.eventName === eventName &&
            JSON.stringify(e.payload) === JSON.stringify(params)
        );
      },
      waitForEvent: async (eventName, timeout = 5000) => {
        const startTime = Date.now();
        while (Date.now() - startTime < timeout) {
          if (broker.test.eventEmitted(eventName)) {
            return true;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(`Timeout waiting for event "${eventName}"`);
      },
      clearEvents: () => {
        this.events.length = 0;
      },
    });
  }
}

class MockingCalls {
  constructor() {
    this.calls = [];
    this.mocks = new Map();
  }

  created(broker) {
    const originalCall = broker.call;
    broker.call = async (actionName, params, opts) => {
      this.calls.push({ actionName, params, opts });

      // Check if we have a mock for this call
      const mock = this.mocks.get(actionName);
      if (mock) {
        const mockFn = mock.find(
          (m) =>
            JSON.stringify(m.params) === JSON.stringify(params) &&
            JSON.stringify(m.meta) === JSON.stringify(opts?.meta || {})
        );
        if (mockFn) {
          return mockFn.returnValue;
        }
      }

      return originalCall.call(broker, actionName, params, opts);
    };

    // Add test methods to broker
    Object.assign(broker.test, {
      calls: this.calls,
      mockAction: (actionName) => {
        const mock = {
          params: null,
          meta: {},
          returnValue: null,
          withParams: (params) => {
            mock.params = params;
            return mock;
          },
          withMeta: (meta) => {
            mock.meta = meta;
            return mock;
          },
          returnValue: (value) => {
            mock.returnValue = value;
            if (!this.mocks.has(actionName)) {
              this.mocks.set(actionName, []);
            }
            this.mocks.get(actionName).push(mock);
            return mock;
          },
        };
        return mock;
      },
      actionCalled: (actionName) => {
        return this.calls.some((c) => c.actionName === actionName);
      },
      actionCalledTimes: (actionName) => {
        return this.calls.filter((c) => c.actionName === actionName).length;
      },
      actionCalledWithParams: (actionName, params) => {
        return this.calls.some(
          (c) =>
            c.actionName === actionName &&
            JSON.stringify(c.params) === JSON.stringify(params)
        );
      },
      clearActions: () => {
        this.calls.length = 0;
        this.mocks.clear();
      },
    });
  }
}

const createBroker = async (options = {}, mockServices = []) => {
  const eventCatcher = new EventCatcher();
  const mockingCalls = new MockingCalls();

  const broker = new ServiceBroker({
    logger: false,
    test: true,
    middlewares: [eventCatcher, mockingCalls],
    ...options,
  });

  // Initialize broker.test object
  broker.test = {};

  // Register mock services
  mockServices.forEach((service) => {
    broker.createService(service);
  });

  // Initialize middlewares manually
  eventCatcher.created(broker);
  mockingCalls.created(broker);

  // Start the broker
  await broker.start();

  return broker;
};

module.exports = {
  createBroker,
  EventCatcher,
  MockingCalls,
};
