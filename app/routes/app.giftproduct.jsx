import React, { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import {
  Page,
  Layout,
  LegacyCard,
  BlockStack,
  Checkbox,
  TextField,
  Select,
  Text,
  Button,
  Banner,
  InlineStack,
} from "@shopify/polaris";
import { TitleBar, useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server.js";
import { readFreeGiftRulesMetafield } from "../utils/free-gift-rules-metafield.server.js";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";

export const loader = async ({ request }) => {
  const { session, admin } = await authenticate.admin(request);
  try {
    const savedGiftConfiguration = await readFreeGiftRulesMetafield(admin);
    return json({ shop: session.shop, savedGiftConfiguration, metafieldError: null });
  } catch (error) {
    console.error("Error loading free gift metafield:", error);
    return json({
      shop: session.shop,
      savedGiftConfiguration: null,
      metafieldError: error.message || "Unable to load saved free gift settings",
    });
  }
};

const createRule = () => ({
  clientId: `${Date.now()}-${Math.random()}`,
  selectedProduct: null,
  condition: {
    type: "order_value",
    minimumSpend: "",
    product: null,
    minimumQuantity: "",
  },
});

const MAX_GIFT_RULES = 20;

const isCompleteRule = (rule) => {
  if (!rule.selectedProduct?.handle) return false;
  if (rule.condition.type === "order_value") return Number(rule.condition.minimumSpend) > 0;
  if (rule.condition.type === "specific_product") return Boolean(rule.condition.product?.handle);
  return Number(rule.condition.minimumQuantity) > 0;
};

const ruleDescription = (rule) => {
  switch (rule.condition.type) {
    case "specific_product":
      return rule.condition.product?.title || "No trigger product selected";
    case "quantity":
      return `Buy ${rule.condition.minimumQuantity || 0} items`;
    default:
      return `Spend ₹${rule.condition.minimumSpend || 0}`;
  }
};

export default function GiftProductPage() {
  const { shop, savedGiftConfiguration, metafieldError } = useLoaderData();
  const shopify = useAppBridge();
  const [enabled, setEnabled] = useState(false);
  const [onlyHighestQualifyingGift, setOnlyHighestQualifyingGift] = useState(false);
  const [rules, setRules] = useState([createRule()]);
  const [savedRules, setSavedRules] = useState([]);

  useEffect(() => {
    const applySavedData = (savedData) => {
      if (!savedData) return false;

      setEnabled(Boolean(savedData.enabled));
      const storedRules = Array.isArray(savedData.rules) && savedData.rules.length
        ? savedData.rules
        : savedData.selectedProduct
          ? [{ selectedProduct: savedData.selectedProduct, condition: savedData.condition || { type: "order_value", minimumSpend: savedData.price || 0 } }]
          : [];
      setOnlyHighestQualifyingGift(Boolean(savedData.onlyHighestQualifyingGift && storedRules.length > 1));
      const hydratedRules = storedRules.map((rule) => ({
        clientId: `${Date.now()}-${Math.random()}`,
        selectedProduct: rule.selectedProduct?.handle ? rule.selectedProduct : null,
        condition: {
          type: ["order_value", "specific_product", "quantity"].includes(rule.condition?.type)
            ? rule.condition.type
            : "order_value",
          minimumSpend: String(rule.condition?.minimumSpend ?? ""),
          product: rule.condition?.product?.handle ? rule.condition.product : null,
          minimumQuantity: String(rule.condition?.minimumQuantity ?? ""),
        },
      }));
      setRules(hydratedRules.length ? hydratedRules : [createRule()]);
      setSavedRules(hydratedRules);
      return true;
    };

    async function loadSavedData() {
      try {
        if (applySavedData(savedGiftConfiguration)) return;

        const response = await fetch("/app/api/giftproduct", {
          headers: {
            "X-Shopify-Shop-Domain": shop,
            Accept: "application/json",
          },
        });
        const result = await response.json();
        if (!response.ok || !result?.ok) {
          throw new Error(result?.error || `Unable to load saved free gift settings (HTTP ${response.status})`);
        }
        const savedData = result?.data;
        applySavedData(savedData);
        if (metafieldError) {
          toast.error(`Metafield restore failed: ${metafieldError}`);
        }
      } catch (error) {
        console.error("Error loading gift rules:", error);
        toast.error(error.message || "Unable to load free gift settings.");
      }
    }
    loadSavedData();
  }, [shop, savedGiftConfiguration, metafieldError]);

  const updateRule = (index, updater) => {
    setRules((currentRules) => currentRules.map((rule, ruleIndex) => (
      ruleIndex === index ? updater(rule) : rule
    )));
  };

  const pickProduct = async (index, target) => {
    const currentSelection = target === "gift"
      ? rules[index].selectedProduct
      : rules[index].condition.product;
    const selected = await shopify.resourcePicker({
      type: "product",
      action: "select",
      multiple: false,
      selectionIds: currentSelection?.id ? [{ id: currentSelection.id }] : [],
      filter: { variants: false, draft: false, archived: false },
    });
    const product = selected?.[0];
    if (!product) return;

    const selection = { id: product.id, title: product.title, handle: product.handle };
    updateRule(index, (rule) => target === "gift"
      ? { ...rule, selectedProduct: selection }
      : { ...rule, condition: { ...rule.condition, product: selection } });
  };

  const validateRules = () => rules.every(isCompleteRule);

  const handleSubmit = async () => {
    // Allow an empty draft only while the feature is disabled, so merchants
    // can safely turn free gifts off.
    if (enabled && !validateRules()) {
      toast.error("Select a gift product and complete the condition for every rule.");
      return;
    }

    const normalizedRules = rules.map((rule) => ({
      selectedProduct: rule.selectedProduct,
      condition: {
        ...rule.condition,
        minimumSpend: Number(rule.condition.minimumSpend) || 0,
        minimumQuantity: Number(rule.condition.minimumQuantity) || 0,
      },
    }));
    const hasMultipleCompleteRules = normalizedRules.filter(isCompleteRule).length > 1;

    try {
      const response = await fetch("/app/api/giftproduct", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          onlyHighestQualifyingGift: onlyHighestQualifyingGift && hasMultipleCompleteRules,
          rules: enabled ? normalizedRules : normalizedRules.filter(isCompleteRule),
          shop,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result?.ok) throw new Error(result?.error || "Could not save the gift rules.");

      setSavedRules(rules);
      if (!hasMultipleCompleteRules) setOnlyHighestQualifyingGift(false);
      toast.success("Free gift rules saved.");
    } catch (error) {
      toast.error(error.message);
    }
  };

  return (
    <>
      <Page>
        <TitleBar title="Free gift rules" />
        <Layout>
          <Layout.Section>
            <BlockStack gap="500">
              <LegacyCard sectioned>
                <BlockStack gap="300">
                  <Checkbox
                    label="Enable free gifts"
                    checked={enabled}
                    onChange={setEnabled}
                    helpText="A qualifying cart automatically receives each eligible gift."
                  />
                  <Banner tone="info">
                    Create a separate rule for every free gift. Each rule can use an order value, a specific Shopify product, or an item quantity condition.
                  </Banner>
                  <Banner tone="warning">
                    Set each gift product&apos;s price to ₹0 in Shopify. This cart drawer can add and label the gift, but Shopify controls the product price at checkout.
                  </Banner>
                </BlockStack>
              </LegacyCard>

              {rules.length > 1 && (
                <LegacyCard sectioned>
                  <Checkbox
                    label="Only add the last qualifying free gift"
                    checked={onlyHighestQualifyingGift}
                    onChange={setOnlyHighestQualifyingGift}
                    helpText="When multiple rules qualify, keep only the gift from the last qualifying rule in this list. Earlier free gifts are removed."
                  />
                </LegacyCard>
              )}

              {rules.map((rule, index) => (
                <LegacyCard key={rule.clientId} title={`Free gift ${index + 1}`} sectioned>
                  <BlockStack gap="400">
                    <BlockStack gap="200">
                      <Text as="h3" variant="headingSm">Gift product</Text>
                      <InlineStack gap="300" blockAlign="center">
                        <Button onClick={() => pickProduct(index, "gift")}>{rule.selectedProduct ? "Change gift product" : "Select gift product"}</Button>
                        <Text as="span" variant="bodySm" tone="subdued">
                          {rule.selectedProduct ? rule.selectedProduct.title : "No gift product selected"}
                        </Text>
                      </InlineStack>
                    </BlockStack>

                    <Select
                      label="Eligibility condition"
                      value={rule.condition.type}
                      onChange={(type) => updateRule(index, (current) => ({ ...current, condition: { ...current.condition, type } }))}
                      options={[
                        { label: "Order value", value: "order_value" },
                        { label: "Specific product", value: "specific_product" },
                        { label: "Quantity", value: "quantity" },
                      ]}
                    />

                    {rule.condition.type === "order_value" && (
                      <TextField
                        label="Minimum cart subtotal"
                        value={rule.condition.minimumSpend}
                        onChange={(minimumSpend) => updateRule(index, (current) => ({ ...current, condition: { ...current.condition, minimumSpend } }))}
                        type="number"
                        prefix="₹"
                        placeholder="15000"
                        autoComplete="off"
                        helpText="Calculated before taxes and shipping."
                      />
                    )}
                    {rule.condition.type === "specific_product" && (
                      <BlockStack gap="200">
                        <Button onClick={() => pickProduct(index, "trigger")}>{rule.condition.product ? "Change required product" : "Select required product"}</Button>
                        <Text as="p" variant="bodySm" tone="subdued">
                          {rule.condition.product ? rule.condition.product.title : "Choose the product that must be in the cart."}
                        </Text>
                      </BlockStack>
                    )}
                    {rule.condition.type === "quantity" && (
                      <TextField
                        label="Minimum item quantity"
                        value={rule.condition.minimumQuantity}
                        onChange={(minimumQuantity) => updateRule(index, (current) => ({ ...current, condition: { ...current.condition, minimumQuantity } }))}
                        type="number"
                        placeholder="3"
                        autoComplete="off"
                        helpText="The customer must buy this many cart items to unlock this gift."
                      />
                    )}

                    {rules.length > 1 && (
                      <Button tone="critical" onClick={() => setRules((currentRules) => currentRules.filter((_, ruleIndex) => ruleIndex !== index))}>
                        Remove this gift rule
                      </Button>
                    )}
                  </BlockStack>
                </LegacyCard>
              ))}

              <InlineStack gap="300">
                <Button
                  disabled={rules.length >= MAX_GIFT_RULES}
                  onClick={() => setRules((currentRules) => [...currentRules, createRule()])}
                >
                  Add another free gift
                </Button>
                <Button variant="primary" onClick={handleSubmit}>Save free gift rules</Button>
              </InlineStack>
              {rules.length >= MAX_GIFT_RULES && (
                <Text as="p" variant="bodySm" tone="subdued">You can create up to {MAX_GIFT_RULES} free gift rules.</Text>
              )}
            </BlockStack>
          </Layout.Section>

          <Layout.Section variant="oneThird">
            <LegacyCard title="Saved free gifts" sectioned>
              <BlockStack gap="300">
                {savedRules.length ? savedRules.map((rule) => (
                  <BlockStack key={rule.clientId} gap="100">
                    <Text as="p" variant="bodyMd" fontWeight="semibold">{rule.selectedProduct?.title || "Gift product"}</Text>
                    <Text as="p" variant="bodySm" tone="subdued">{ruleDescription(rule)}</Text>
                  </BlockStack>
                )) : <Text as="p" tone="subdued">No free gifts have been saved yet.</Text>}
              </BlockStack>
            </LegacyCard>
          </Layout.Section>
        </Layout>
      </Page>
      <ToastContainer position="top-right" autoClose={3000} hideProgressBar={false} newestOnTop closeOnClick pauseOnHover />
    </>
  );
}
