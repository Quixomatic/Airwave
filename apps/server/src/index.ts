/**
 * Server entry. Registers the workflow world, THEN loads the app.
 *
 * The order is the point: the bundlers hoist every static import of a module ahead of its body, so registering
 * the world inside the app module would still run after the workflow SDK had loaded and fallen back to requiring
 * the world from process.cwd() (see workflow-world.ts, GitHub #162). The dynamic import below only starts once the
 * world is registered.
 */
import "./workflow-world";

const { default: server } = await import("./server");

export default server;
