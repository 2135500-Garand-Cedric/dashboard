import { Prisma } from "@/generated/prisma";
import { currentActor } from "./context.mjs";

const owned = new Set(
  Prisma.dmmf.datamodel.models
    .filter((model) =>
      model.fields.some(
        (field) => field.name === "userId" && field.kind === "scalar",
      ),
    )
    .map((model) => model.name),
);

// Defense in depth for scoped application requests, including transactions.
// Background jobs use explicit user IDs; SQL readers bind currentUserId directly.
export const dataScope = Prisma.defineExtension({
  name: "authenticated-data-scope",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const actor = currentActor();
        if (!actor || (!owned.has(model) && model !== "User"))
          return query(args);
        type Data = Record<string, unknown>;
        const input = args as unknown as {
          where?: Data;
          data?: Data | Data[];
          create?: Data;
          update?: Data;
        };
        const key = model === "User" ? "id" : "userId";
        if (
          ["create", "createMany", "createManyAndReturn"].includes(operation)
        ) {
          const rows = Array.isArray(input.data) ? input.data : [input.data];
          for (const row of rows) {
            if (!row) continue;
            if (row[key] !== undefined && row[key] !== actor.id)
              throw new Error("Cross-account creation is not allowed.");
            row[key] = actor.id;
          }
        } else {
          const previous = input.where || {};
          input.where = {
            ...previous,
            [key]: actor.id,
            ...(previous[key] !== undefined && previous[key] !== actor.id
              ? { AND: [previous] }
              : {}),
          };
          const data = Array.isArray(input.data) ? null : input.data;
          if (data?.[key] !== undefined && data[key] !== actor.id)
            throw new Error("Record ownership cannot be changed.");
          if (operation === "upsert") {
            if (
              input.create?.[key] !== undefined &&
              input.create[key] !== actor.id
            )
              throw new Error("Cross-account creation is not allowed.");
            input.create = { ...input.create, [key]: actor.id };
            if (
              input.update?.[key] !== undefined &&
              input.update[key] !== actor.id
            )
              throw new Error("Record ownership cannot be changed.");
          }
        }
        return query(args);
      },
    },
  },
});
