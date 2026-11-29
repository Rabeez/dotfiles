// Portable JSON-schema RPC contract. Rpc.define is an identity helper; keeping
// this dependency-free also lets the standalone regression suite import it.
export const LspStatus = {
  id: "dotfiles.lsp",
  methods: {
    status: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: {
          configured: { type: "integer", minimum: 0 },
          servers: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                state: { type: "string", enum: ["starting", "running", "stopped", "failed"] },
                documents: { type: "integer", minimum: 0 },
              },
              required: ["id", "state", "documents"],
              additionalProperties: false,
            },
          },
        },
        required: ["configured", "servers"],
        additionalProperties: false,
      },
    },
  },
  events: {},
} as const
