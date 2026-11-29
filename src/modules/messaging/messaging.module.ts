import type { FastifyInstance } from "fastify";
import { Type } from "@sinclair/typebox";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";

import { publishEvent } from "../../core/messaging/publisher";
import {
    getRabbitMQChannel,
    rabbitMQExchange
} from "../../core/messaging/rabbitmq";

const QUEUE_NAME = "avicore.api-storage-test";
const ROUTING_KEY = "avicore.test.message";

export async function messagingModule(app: FastifyInstance) {
    const api = app.withTypeProvider<TypeBoxTypeProvider>();
    const channel = getRabbitMQChannel();

    await channel.assertQueue(QUEUE_NAME, {
        durable: true
    });

    await channel.bindQueue(
        QUEUE_NAME,
        rabbitMQExchange,
        ROUTING_KEY
    );

    api.post(
        "/messaging/publish",
        {
            schema: {
                body: Type.Object({
                    message: Type.String({
                        minLength: 1,
                        maxLength: 1000
                    })
                })
            }
        },
        async (request, reply) => {
            const payload = {
                message: request.body.message,
                source: "AviCore API",
                timestamp: new Date().toISOString()
            };

            const published = await publishEvent(
                ROUTING_KEY,
                payload
            );

            if (!published) {
                return reply.code(503).send({
                    success: false,
                    message: "RabbitMQ publish buffer is full"
                });
            }

            return reply.code(202).send({
                success: true,
                message: "Message submitted to RabbitMQ",
                data: {
                    queue: QUEUE_NAME,
                    routingKey: ROUTING_KEY,
                    payload
                }
            });
        }
    );
}
