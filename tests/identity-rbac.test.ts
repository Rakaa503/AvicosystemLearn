import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it
} from "bun:test";

import Fastify, {
    type FastifyInstance
} from "fastify";

import { randomUUID } from "node:crypto";

import { prisma } from "../src/core/database/prisma";
import { tokenService } from "../src/modules/identity/services/token.service";
import { identityModule } from "../src/modules/identity/identity.module";
import { registerErrorHandler } from "../src/core/errors/error-handler";

const testId = randomUUID().replaceAll("-", "").slice(0, 12);

const registrationEmail = `rbac-test-${testId}@example.test`;
const registrationUsername = `rbac_test_${testId}`;

let app: FastifyInstance;

let userId = "";
let developerId = "";

let userToken = "";
let developerToken = "";

describe("Identity RBAC Integration", () => {
    beforeAll(async () => {
        await prisma.$connect();

        const user = await prisma.user.create({
            data: {
                email: `user-${testId}@example.test`,
                username: `user_${testId}`,
                passwordHash: "integration-test-hash",
                role: "USER"
            }
        });

        userId = user.id;

        const developer = await prisma.user.create({
            data: {
                email: `developer-${testId}@example.test`,
                username: `developer_${testId}`,
                passwordHash: "integration-test-hash",
                role: "DEVELOPER"
            }
        });

        developerId = developer.id;

        userToken = await tokenService.createAccessToken(
            userId
        );

        developerToken = await tokenService.createAccessToken(
            developerId
        );

        app = Fastify({
            logger: false
        });

        registerErrorHandler(app);

        await app.register(
            async (routes) => {
                await routes.register(identityModule);
            },
            {
                prefix: "/api/v1"
            }
        );

        await app.ready();
    });

    afterAll(async () => {
        if (app) {
            await app.close();
        }

        await prisma.user.deleteMany({
            where: {
                OR: [
                    { id: { in: [userId, developerId] } },
                    { email: registrationEmail }
                ]
            }
        });
    });

    it("rejects requests without an access token", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/v1/identity/developer"
        });

        expect(response.statusCode).toBe(401);
    });

    it("rejects invalid access tokens", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/v1/identity/developer",
            headers: {
                authorization: "Bearer invalid-token"
            }
        });

        expect(response.statusCode).toBe(401);
    });

    it("allows USER to access their own identity", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/v1/identity/me",
            headers: {
                authorization: `Bearer ${userToken}`
            }
        });

        expect(response.statusCode).toBe(200);
        expect(response.json().data.userId).toBe(userId);
    });

    it("rejects USER from developer endpoint", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/v1/identity/developer",
            headers: {
                authorization: `Bearer ${userToken}`
            }
        });

        expect(response.statusCode).toBe(403);
    });

    it("allows DEVELOPER to access developer endpoint", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/v1/identity/developer",
            headers: {
                authorization: `Bearer ${developerToken}`
            }
        });

        expect(response.statusCode).toBe(200);
        expect(response.json().data.userId).toBe(developerId);
        expect(response.json().data.role).toBe("DEVELOPER");
    });

    it("uses the latest database role instead of a stale JWT role", async () => {
        await prisma.user.update({
            where: { id: userId },
            data: { role: "DEVELOPER" }
        });

        try {
            const response = await app.inject({
                method: "GET",
                url: "/api/v1/identity/developer",
                headers: {
                    authorization: `Bearer ${userToken}`
                }
            });

            expect(response.statusCode).toBe(200);
            expect(response.json().data.role).toBe("DEVELOPER");
        } finally {
            await prisma.user.update({
                where: { id: userId },
                data: { role: "USER" }
            });
        }
    });

    it("rejects inactive accounts on authenticated endpoints", async () => {
        await prisma.user.update({
            where: { id: userId },
            data: { isActive: false }
        });

        try {
            const response = await app.inject({
                method: "GET",
                url: "/api/v1/identity/me",
                headers: {
                    authorization: `Bearer ${userToken}`
                }
            });

            expect(response.statusCode).toBe(401);
        } finally {
            await prisma.user.update({
                where: { id: userId },
                data: { isActive: true }
            });
        }
    });

    it("does not allow public registration to create a DEVELOPER", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/api/v1/identity/register",
            payload: {
                email: registrationEmail,
                username: registrationUsername,
                password: "RBAC-Test-Password-2026!",
                role: "DEVELOPER"
            }
        });

        if (response.statusCode === 201) {
            expect(response.json().data.role).toBe("USER");
        } else {
            expect(response.statusCode).toBe(400);

            const createdUser = await prisma.user.findUnique({
                where: {
                    email: registrationEmail
                }
            });

            expect(createdUser).toBeNull();
        }
    });

    it("denies an existing developer token immediately after role demotion", async () => {
        await prisma.user.update({
            where: { id: developerId },
            data: { role: "USER" }
        });

        try {
            const response = await app.inject({
                method: "GET",
                url: "/api/v1/identity/developer",
                headers: {
                    authorization: `Bearer ${developerToken}`
                }
            });

            expect(response.statusCode).toBe(403);
        } finally {
            await prisma.user.update({
                where: { id: developerId },
                data: { role: "DEVELOPER" }
            });
        }
    });});
