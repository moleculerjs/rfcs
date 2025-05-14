const { createBroker } = require("./testing");

describe("Moleculer Testing Utilities", () => {
  let broker;

  beforeEach(async () => {
    broker = await createBroker();
  });

  afterEach(async () => {
    await broker.stop();
  });

  describe("Event Testing", () => {
    it("should track emitted events", async () => {
      broker.emit("test.event", { data: "test" });

      expect(broker.test.eventEmitted("test.event")).toBe(true);
      expect(broker.test.eventEmittedTimes("test.event")).toBe(1);
      expect(
        broker.test.eventEmittedWithParams("test.event", { data: "test" })
      ).toBe(true);
    });

    it("should wait for events", async () => {
      setTimeout(() => {
        broker.emit("delayed.event", { data: "delayed" });
      }, 100);

      await broker.test.waitForEvent("delayed.event");

      expect(broker.test.eventEmitted("delayed.event")).toBe(true);
    });
  });

  describe("Action Mocking", () => {
    it("should mock action calls", async () => {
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

    it("should handle multiple mock responses", async () => {
      broker.test
        .mockAction("users.get")
        .withParams({ id: 5 })
        .returnValue({ id: 5, name: "John" });

      broker.test
        .mockAction("users.get")
        .withParams({ id: 6 })
        .returnValue({ id: 6, name: "Jane" });

      const result1 = await broker.call("users.get", { id: 5 });
      const result2 = await broker.call("users.get", { id: 6 });

      expect(result1).toEqual({ id: 5, name: "John" });
      expect(result2).toEqual({ id: 6, name: "Jane" });
    });
  });

  describe("Mock Services", () => {
    it("should create broker with mock services", async () => {
      const postsListFn = jest.fn(async () => [1, 2, 3]);

      const mockBroker = await createBroker(
        {
          nodeID: "test-node",
        },
        [
          {
            name: "posts",
            actions: {
              list: postsListFn,
            },
          },
        ]
      );

      const result = await mockBroker.call("posts.list", { limit: 5 });

      expect(result).toEqual([1, 2, 3]);
      expect(postsListFn).toHaveBeenCalledTimes(1);
      expect(postsListFn.mock.calls[0][0].params).toEqual({ limit: 5 });

      await mockBroker.stop();
    });
  });
});
