const NAMESPACE = "custom";
const KEY = "quickcart_free_gift_rules";

export async function readFreeGiftRulesMetafield(admin) {
  const response = await admin.graphql(`
    query GetFreeGiftRules {
      shop {
        metafield(namespace: "${NAMESPACE}", key: "${KEY}") {
          value
        }
      }
    }
  `);
  const payload = await response.json();

  if (payload?.errors?.length) {
    throw new Error(payload.errors.map((error) => error.message).join(", "));
  }

  const value = payload?.data?.shop?.metafield?.value;
  if (!value) return null;

  let configuration;
  try {
    configuration = JSON.parse(value);
  } catch {
    throw new Error("Saved free gift settings are not valid JSON");
  }

  if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) {
    throw new Error("Saved free gift settings have an invalid format");
  }

  return configuration;
}

export async function saveFreeGiftRulesMetafield(admin, configuration) {
  const shopResponse = await admin.graphql(`
    query GetShopForFreeGiftRules {
      shop {
        id
      }
    }
  `);
  const shopPayload = await shopResponse.json();
  const shopId = shopPayload?.data?.shop?.id;

  if (shopPayload?.errors?.length || !shopId) {
    throw new Error(shopPayload?.errors?.map((error) => error.message).join(", ") || "Unable to access shop metafields");
  }

  const response = await admin.graphql(`
    mutation SaveFreeGiftRules($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        userErrors {
          field
          message
        }
      }
    }
  `, {
    variables: {
      metafields: [{
        ownerId: shopId,
        namespace: NAMESPACE,
        key: KEY,
        type: "json",
        value: JSON.stringify(configuration),
      }],
    },
  });
  const payload = await response.json();
  const errors = [
    ...(payload?.errors || []),
    ...(payload?.data?.metafieldsSet?.userErrors || []),
  ];

  if (errors.length) {
    throw new Error(errors.map((error) => error.message).filter(Boolean).join(", "));
  }

  return configuration;
}
