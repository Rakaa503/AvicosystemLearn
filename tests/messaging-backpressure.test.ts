import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { ConfirmChannel } from "amqplib";

import {
    createEventPublisher
} from "../src/core/messaging/publisher";

type ConfirmCallback = (error: Error | null) => void;

class FakeConfirmChannel extends EventEmitter {
    publishCalls = 0;

    results: boolean[] = [];

    callbacks: ConfirmCallback[] = [];

    publish(
        _exchange: string,
        _routingKey: string,
        _content: Buffer,
        _options: unknown,
        callback?: ConfirmCallback
    ): boolean {
        this.publishCalls++;

        if (callback) {
            this.callbacks.push(callback);
        }

        return this.results.shift() ?? true;
    }
}

describe("RabbitMQ Publisher Backpressure", () => {
    test("waits for both broker confirmation and drain", async () => {
        const fake = new FakeConfirmChannel();

        fake.results.push(false);

        const channel = fake as unknown as ConfirmChannel;

        const publish = createEventPublisher(
            channel,
            "avicore.events"
        );

        let completed = false;

        const result = publish("test.backpressure", {
            message: "Backpressure test"
        }).then(() => {
            completed = true;
        });

        expect(fake.publishCalls).toBe(1);

        fake.callbacks[0]!(null);

        await Promise.resolve();

        expect(completed).toBe(false);

        fake.emit("drain");

        await result;

        expect(completed).toBe(true);
    });

    test("prevents concurrent publishing while buffer is blocked", async () => {
        const fake = new FakeConfirmChannel();

        fake.results.push(false, true);

        const channel = fake as unknown as ConfirmChannel;

        const publish = createEventPublisher(
            channel,
            "avicore.events"
        );

        const first = publish("test.backpressure", {
            message: "First message"
        });

        const second = publish("test.backpressure", {
            message: "Second message"
        });

        expect(fake.publishCalls).toBe(1);

        fake.callbacks[0]!(null);
        fake.emit("drain");

        await first;
        await Promise.resolve();

        expect(fake.publishCalls).toBe(2);

        fake.callbacks[1]!(null);

        await second;

        expect(fake.publishCalls).toBe(2);
    });
});
