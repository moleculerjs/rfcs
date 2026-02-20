const { createBroker } = require("./testing");

describe("Moleculer Testing Utilities", () => {
	let broker;

	beforeEach(async () => {
		broker = await createBroker();
	});

	afterEach(async () => {
		if (broker) await broker.stop();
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

		it("should track broadcast events", async () => {
			broker.broadcast("test.broadcast", { data: "broadcast" });

			expect(broker.test.eventEmitted("test.broadcast", "broadcast")).toBe(
				true
			);
			expect(
				broker.test.eventEmittedTimes("test.broadcast", "broadcast")
			).toBe(1);
		});

		it("should track broadcastLocal events", async () => {
			broker.broadcastLocal("test.broadcastLocal", { data: "local" });

			expect(
				broker.test.eventEmitted("test.broadcastLocal", "broadcastLocal")
			).toBe(true);
		});

		it("should support partial param matching", async () => {
			broker.emit("test.event", { id: 1, name: "test", extra: "data" });

			expect(
				broker.test.eventEmittedWithParams(
					"test.event",
					{ id: 1 },
					undefined,
					true
				)
			).toBe(true);
		});

		it("should wait for events", async () => {
			setTimeout(() => {
				broker.emit("delayed.event", { data: "delayed" });
			}, 100);

			await broker.test.waitForEvent("delayed.event");

			expect(broker.test.eventEmitted("delayed.event")).toBe(true);
		});

		it("should wait for events with predicate", async () => {
			setTimeout(() => {
				broker.emit("filtered.event", { id: 1 });
			}, 50);
			setTimeout(() => {
				broker.emit("filtered.event", { id: 2 });
			}, 100);

			const result = await broker.test.waitForEvent(
				"filtered.event",
				(payload) => payload.id === 2,
				5000
			);

			expect(result.payload.id).toBe(2);
		});

		it("should clear events", async () => {
			broker.emit("test.event", { data: "test" });
			broker.test.clearEvents();

			expect(broker.test.eventEmitted("test.event")).toBe(false);
			expect(broker.test.eventEmittedTimes("test.event")).toBe(0);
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
			expect(
				broker.test.actionCalledWithParams("users.get", { id: 5 })
			).toBe(true);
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

		it("should support meta matching", async () => {
			broker.test
				.mockAction("users.get")
				.withParams({ id: 5 })
				.withMeta({ user: "admin" })
				.returnValue({ id: 5, name: "John" });

			const result = await broker.call(
				"users.get",
				{ id: 5 },
				{ meta: { user: "admin" } }
			);

			expect(result).toEqual({ id: 5, name: "John" });
		});

		it("should support delay", async () => {
			broker.test
				.mockAction("slow.action")
				.delay(50)
				.returnValue({ done: true });

			const start = Date.now();
			await broker.call("slow.action", {});
			const elapsed = Date.now() - start;

			expect(elapsed).toBeGreaterThanOrEqual(45);
		});

		it("should support throwError", async () => {
			broker.test
				.mockAction("failing.action")
				.throwError(new Error("Test error"));

			await expect(broker.call("failing.action", {})).rejects.toThrow(
				"Test error"
			);
		});

		it("should support returnUsing for dynamic values", async () => {
			broker.test
				.mockAction("dynamic.action")
				.returnUsing(({ params }) => ({ doubled: params.value * 2 }));

			const result = await broker.call("dynamic.action", { value: 5 });

			expect(result).toEqual({ doubled: 10 });
		});

		it("should support times limit", async () => {
			broker.test
				.mockAction("limited.action")
				.times(2)
				.returnValue({ count: 1 });

			const result1 = await broker.call("limited.action", {});
			const result2 = await broker.call("limited.action", {});

			// Third call should fail as mock is exhausted
			await expect(broker.call("limited.action", {})).rejects.toThrow();
		});

		it("should get action calls", async () => {
			await broker.call("test.action", { id: 1 });
			await broker.call("test.action", { id: 2 });

			const calls = broker.test.getActionCalls("test.action");

			expect(calls).toHaveLength(2);
			expect(calls[0].params).toEqual({ id: 1 });
			expect(calls[1].params).toEqual({ id: 2 });
		});

		it("should clear actions", async () => {
			await broker.call("test.action", {});
			broker.test.clearActions();

			expect(broker.test.actionCalled("test.action")).toBe(false);
			expect(broker.test.actionCalledTimes("test.action")).toBe(0);
		});
	});

	describe("Mock Services", () => {
		it("should create broker with mock services", async () => {
			const mockFn = jest.fn(async () => [1, 2, 3]);

			const mockBroker = await createBroker(
				{ nodeID: "test-node" },
				[
					{
						name: "posts",
						actions: {
							list: mockFn,
						},
					},
				]
			);

			const result = await mockBroker.call("posts.list", { limit: 5 });

			expect(result).toEqual([1, 2, 3]);
			expect(mockFn).toHaveBeenCalledTimes(1);
			expect(mockFn.mock.calls[0][0].params).toEqual({ limit: 5 });

			await mockBroker.stop();
		});

		it("should allow custom broker options", async () => {
			const mockBroker = await createBroker({
				nodeID: "custom-node",
				namespace: "test",
			});

			expect(mockBroker.nodeID).toBe("custom-node");
			expect(mockBroker.namespace).toBe("test");

			await mockBroker.stop();
		});
	});
});
