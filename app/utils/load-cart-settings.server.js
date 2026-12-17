import connectDatabase from "../lib/dbconnect.js";
import Settings from "../models/settings.js";
import { readCartDrawerBottomContentMetafields } from "./cart-drawer-bottom-content.server.js";

async function readCheckoutHtml(admin) {
  try {
    const response = await admin.graphql(`
      query {
        shop {
          metafield(namespace: "custom", key: "third_party_checkout_html") { value }
        }
      }
    `);
    return (await response.json()).data?.shop?.metafield?.value || "";
  } catch (error) {
    console.warn("Error fetching checkout HTML:", error);
    return "";
  }
}

export async function loadCartSettings(shop, admin) {
  const emptyContent = { text: "", imageUrl: "" };
  const [settings, thirdPartyHtmlContent, cartDrawerBottomContent] = await Promise.all([
    connectDatabase().then(() => Settings.findOne({ shop }).lean()),
    admin ? readCheckoutHtml(admin) : "",
    admin ? readCartDrawerBottomContentMetafields(admin).catch((error) => {
      console.warn("Error fetching cart drawer bottom content:", error);
      return emptyContent;
    }) : emptyContent,
  ]);

  // Step 5: Return settings or default values if not found
  // Merge third-party HTML from metafield into settings
  return settings ? {
    ...settings,
    cartDrawer: {
      ...settings.cartDrawer,
    },
    thirdPartyIntegration: {
      ...settings.thirdPartyIntegration,
      htmlContent: thirdPartyHtmlContent || settings.thirdPartyIntegration?.htmlContent || ""
    },
    cartDrawerBottomContent,
  } : {
    // Default settings structure when no settings exist in database
    shop,
    // Countdown/Timer settings
    countdown: {
      show_countdown: false,
      count_down_bg: "#5B9BD5",
      countdown_text_color: "#ffffff",
      countdown_chip_bg: "#ffffff",
      countdown_chip_text: "#2c3e50",
      countdown_border_radius: 50
    },
    // Cart Drawer styling settings
    cartDrawer: {
      body_color: "#f0e5e7",
      text_color: "#000",
      border_radius: 10,
      button_color: "#000000",
      button_text_color: "#fff",
      button_border_radius: 10
    },
    // Announcement Bar settings
    announcementBar: {
      enabled: false,
      content: "Free shipping order above 999, Get 10% Off order above 1999",
      background_color: "#f0e5e7",
      text_color: "#000"
    },
    // Collection selection settings
    collection: {
      enabled: false,
      selectedCollection: {
        title: "",
        handle: ""
      }
    },
    // Product selection settings
    product: {
      enabled: false,
      selectedProduct: {
        handle: "",
        title: "",
        id: ""
      },
      productInfo: "🎁 ADD MYSTERYBOX WORTH ₹199"
    },
    // Third-party integration settings
    thirdPartyIntegration: {
      enabled: false,
      htmlContent: thirdPartyHtmlContent || ""
    },
    // Shipping Bar settings
    shippingBar: {
      enabled: false,
      threshold: 999,
      fillColor: "",
      bgColor: "",
      textColor: "",
      message: ""
    },
    cartNoteDeliveryEstimate:{
      cartnoteenable: false,
      estimatedeliveryenable: false,
      estimatedeliverydate: 7
    },
    cartDrawerBottomContent,
  };
}
