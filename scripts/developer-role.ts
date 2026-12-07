import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

import { prisma } from "../src/core/database/prisma";

async function main() {
    const [action, rawEmail] = process.argv.slice(2);

    if (
        !["promote", "demote"].includes(action ?? "") ||
        !rawEmail
    ) {
        throw new Error(
            "Usage: bun run scripts/developer-role.ts <promote|demote> <email>"
        );
    }

    const email = rawEmail.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error("Invalid email address");
    }

    const targetRole =
        action === "promote" ? "DEVELOPER" : "USER";

    const confirmationPhrase =
        `${action.toUpperCase()} ${email}`;

    const readline = createInterface({
        input: stdin,
        output: stdout
    });

    try {
        console.log("\nAviCore Developer Provisioning");
        console.log("--------------------------------");
        console.log(`Action       : ${action}`);
        console.log(`Target email : ${email}`);
        console.log(`Target role  : ${targetRole}`);
        console.log("--------------------------------");

        const confirmation = await readline.question(
            `Type "${confirmationPhrase}" to continue: `
        );

        if (confirmation.trim() !== confirmationPhrase) {
            console.log("Operation cancelled.");
            process.exitCode = 1;
            return;
        }

        await prisma.$connect();

        const user = await prisma.user.findUnique({
            where: { email }
        });

        if (!user) {
            throw new Error("User account not found");
        }

        if (action === "promote" && !user.isActive) {
            throw new Error(
                "Cannot promote an inactive account"
            );
        }

        if (user.role === targetRole) {
            console.log(
                `Account already has role ${targetRole}`
            );
            return;
        }

        const updatedUser = await prisma.user.update({
            where: { id: user.id },
            data: {
                role: targetRole
            },
            select: {
                email: true,
                username: true,
                role: true,
                isActive: true
            }
        });

        console.log("\nRole updated successfully.");
        console.table(updatedUser);
    } finally {
        readline.close();
        await prisma.$disconnect();
    }
}

await main().catch((error: unknown) => {
    console.error(
        "[Developer Provisioning]",
        error instanceof Error ? error.message : error
    );

    process.exitCode = 1;
});