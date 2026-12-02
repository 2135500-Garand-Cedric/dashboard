import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const verbs = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name);
    return entry.isDirectory() ? files(name) : [name];
  });
}

export function accessInventory() {
  const inventory = {};
  for (const filename of files(path.join(root, "src/app/api"))
    .filter((name) => name.endsWith("/route.ts"))
    .sort()) {
    const relative = path.relative(
      path.join(root, "src/app"),
      path.dirname(filename),
    );
    const source = fs.readFileSync(filename, "utf8");
    const ast = ts.createSourceFile(
      filename,
      source,
      ts.ScriptTarget.Latest,
      true,
    );
    const methods = {};
    for (const node of ast.statements) {
      if (ts.isFunctionDeclaration(node) && verbs.includes(node.name?.text)) {
        const first = node.body.statements[0].getText(ast);
        let policy;
        if (/await requireOwner\(/.test(first))
          policy = { guard: "requireOwner", scope: "owner" };
        else if (/await requirePermission\(/.test(first)) {
          const capability = /requirePermission\(\s*["']([^"']+)["']/.exec(
            first,
          )?.[1];
          if (!capability)
            throw new Error(
              `Use an explicit permission for ${relative} ${node.name.text}`,
            );
          policy = { guard: "requirePermission", capability, scope: "own" };
        } else if (/await getActor\(/.test(first))
          policy = { guard: "getActor", scope: "self" };
        else if (
          relative === "api/email/process" &&
          /authorizedEmailWorker/.test(first)
        )
          policy = { guard: "authorizedEmailWorker", scope: "worker" };
        else if (
          relative === "api/registration/invite" &&
          /sameOrigin/.test(first)
        )
          policy = { guard: "single-use-invitation", scope: "public-auth" };
        else
          throw new Error(
            `No declared access boundary for ${relative} ${node.name.text}`,
          );
        methods[node.name.text] = policy;
      } else if (
        ts.isExportDeclaration(node) &&
        node.exportClause &&
        ts.isNamedExports(node.exportClause)
      ) {
        for (const exported of node.exportClause.elements) {
          if (!verbs.includes(exported.name.text)) continue;
          if (relative !== "api/auth/[...nextauth]")
            throw new Error(`Review exported handler in ${relative}`);
          methods[exported.name.text] = {
            guard: "NextAuth",
            scope: "public-auth",
          };
        }
      } else if (
        ts.isVariableStatement(node) &&
        node.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        )
      ) {
        for (const declaration of node.declarationList.declarations)
          if (verbs.includes(declaration.name.getText(ast)))
            throw new Error(
              `Declare an explicit handler policy in ${relative}`,
            );
      }
    }
    inventory[`/${relative}`] = methods;
  }
  return inventory;
}

if (process.argv.includes("--write")) {
  fs.writeFileSync(
    path.join(root, "src/lib/accounts/route-policies.json"),
    JSON.stringify(accessInventory(), null, 2) + "\n",
  );
}
