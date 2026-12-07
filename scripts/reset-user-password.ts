import { prisma } from "../src/core/database/prisma";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

async function main() {
    const email = (process.argv[2] ?? "").trim().toLowerCase();
    const password = Bun.env.AVICORE_RESET_PASSWORD;

    if (!email || !password) {
        throw new Error("Email and reset password are required");
    }

    if (password.length < 8) {
        throw new Error("Password must be at least 8 characters");
    }

    const user = await prisma.user.findUnique({
        where: { email },
        select: {
            id: true,
            email: true,
            username: true,
            role: true,
            isActive: true
        }
    });

    if (!user) {
        throw new Error("User account not found");
    }

    if (!user.isActive) {
        throw new Error("Cannot reset password for inactive account");
    }

    const readline = createInterface({
        input: stdin,
        output: stdout
    });

    try {
        console.log("\nAviCore Password Reset");
        console.log("-------------------------------");
        console.log(`Email    : ${user.email}`);
        console.log(`Username : ${user.username}`);
        console.log(`Role     : ${user.role}`);
        console.log("-------------------------------");

        const confirmation = await readline.question(
            `Type "RESET PASSWORD ${email}" to continue: `
        );

        if (confirmation.trim() !== `RESET PASSWORD ${email}`) {
            console.log("Password reset cancelled.");
            return;
        }

        const passwordHash = await Bun.password.hash(password);

        await prisma.$transaction([
            prisma.user.update({
                where: { id: user.id },
                data: { passwordHash }
            }),

            prisma.refreshToken.updateMany({
                where: {
                    userId: user.id,
                    revokedAt: null
                },
                data: {
                    revokedAt: new Date()
                }
            })
        ]);

        console.log("\nPassword reset successfully.");
        console.log(`Account : ${user.email}`);
        console.log(`Role    : ${user.role}`);
        console.log("Refresh tokens: revoked");
    } finally {
        readline.close();
    }
}

try {
    await prisma.$connect();
    await main();
} catch (error) {
    console.error(
        "[Password Reset]",
        error instanceof Error ? error.message : error
    );

    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}
