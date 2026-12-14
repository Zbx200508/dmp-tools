export function getTagCatalogSchema() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "DMP Tag Record",
    type: "object",
    additionalProperties: false,
    required: ["tagName", "sourcePage", "raw"],
    properties: {
      tagId: { type: "string" },
      tagName: { type: "string" },
      tagDescription: { type: "string" },
      categoryPath: {
        type: "array",
        items: { type: "string" },
      },
      sourcePage: { type: "string" },
      valueResolver: {
        type: "object",
        additionalProperties: false,
        properties: {
          type: {
            type: "string",
            enum: ["enum", "search", "range", "text", "item_bound", "unknown"],
          },
          resolverId: { type: "string" },
          searchApi: { type: "string" },
          queryParam: { type: "string" },
          resultLabelField: { type: "string" },
          resultValueField: { type: "string" },
        },
      },
      operatorSupport: {
        type: "object",
        additionalProperties: false,
        properties: {
          and: { type: "boolean" },
          or: { type: "boolean" },
          not: { type: "boolean" },
        },
      },
      valueType: {
        type: "string",
        enum: ["enum", "text", "range", "item-bound", "unknown"],
      },
      valueOptions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: true,
          properties: {
            label: { type: "string" },
            value: { type: "string" },
          },
        },
      },
      periodOptions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: true,
          properties: {
            label: { type: "string" },
            value: { type: "string" },
          },
        },
      },
      behaviorOptions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: true,
          properties: {
            label: { type: "string" },
            value: { type: "string" },
          },
        },
      },
      aliases: {
        type: "array",
        items: { type: "string" },
      },
      supportsMultipleValues: { type: "boolean" },
      resolverMeta: {
        type: "object",
        additionalProperties: true,
      },
      raw: {
        type: "object",
        additionalProperties: true,
      },
    },
  };
}
