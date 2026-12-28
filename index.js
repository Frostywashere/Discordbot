require("dotenv").config();

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

// Draws the welcome image. If it is not installed, the bot still runs and
// sends the plain banner instead.
let canvasLib = null;
try {
  canvasLib = require("@napi-rs/canvas");
  for (const [file, family] of [
    ["700Bold/Poppins_700Bold.ttf", "WelcomeBold"],
    ["500Medium/Poppins_500Medium.ttf", "WelcomeMedium"],
  ]) {
    canvasLib.GlobalFonts.registerFromPath(
      require.resolve(`@expo-google-fonts/poppins/${file}`),
      family
    );
  }
} catch (error) {
  canvasLib = null;
  console.warn("Welcome image drawing is off. Upload the new package.json too:", error.message);
}

const {
  Client,
  Events,
  MessageFlags,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  ThumbnailBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ComponentType,
  AttachmentBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require("discord.js");

// ==================================================
// SETTINGS
// ==================================================

const token = process.env.DISCORD_TOKEN;

// ==================================================
// WL SETTINGS
// ==================================================

const channelId =
  process.env.CHANNEL_ID || "1559369861602353172";

const roleName =
  process.env.ROLE_NAME || "Allowlisted";

// Prefer role IDs so renaming a Discord role does not break WL.
const allowlistedRoleId =
  process.env.ALLOWLISTED_ROLE_ID || "1559019941511037120";

const removeRoleName =
  process.env.REMOVE_ROLE_NAME || "Non Whitelisted";

const nonWhitelistedRoleId =
  process.env.NON_WHITELISTED_ROLE_ID || "1559370235608305734";

// Discord accounts newer than this many days can't get whitelisted.
const minAccountAgeDays = 30;

// ==================================================
// WELCOME SETTINGS
// ==================================================

// Your welcome channel ID. If it is empty, the bot
// uses the first text channel with "welcome" in its name.
const welcomeChannelId =
  process.env.WELCOME_CHANNEL_ID || "1586525993823371314";

const welcomeStoreText =
  "https://store.theslumsrp.cc";

// Name of the checkmark emoji in your Discord server.
const welcomeCheckEmojiName =
  "verify3";

// ==================================================
// STAFF SETTINGS
// ==================================================

const staffRoleId =
  process.env.STAFF_ROLE_ID || "1559019871763955792";

const staffRoleName =
  process.env.STAFF_ROLE_NAME || "Staff";

// ==================================================
// OWNER SETTINGS
// ==================================================

const ownerId =
  process.env.OWNER_ID || "967553808223858699";

// ==================================================
// TRANSCRIPT SETTINGS
// ==================================================

const transcriptChannelId =
  "1559371004403392643";

const publicUrl = (
  process.env.PUBLIC_URL || ""
)
  .replace(/^PUBLIC_URL=/i, "")
  .trim()
  .replace(/\/+$/, "")
  // Discord rejects link buttons that do not start with https://
  .replace(/^(?!https?:\/\/)(?=.)/i, "https://");

// ==================================================
// COMMANDS
// ==================================================

const ticketPanelCommand =
  "$ticketpanel";

const purgeCommand =
  ".purge";

const alertCommand =
  "/alert";

// ==================================================
// CUSTOM EMOJI
// ==================================================

const ticketEmojiId =
  "1566663798645854339";

const ticketEmojiName =
  "largewatermark";

// ==================================================
// FILE PATHS
// ==================================================

const transcriptsFolder =
  path.join(
    __dirname,
    "transcripts"
  );

const assetsFolder =
  path.join(
    __dirname,
    "assets"
  );

const ticketPanelImage = "https://raw.githubusercontent.com/Frostywashere/Discordbot/main/assets/ticket-panel.png";
// Background for the welcome image.
const bannerImage = "https://raw.githubusercontent.com/Frostywashere/Discordbot/main/assets/banner.png";
// Logo in the top right of the WL message.
const logoImage = "https://raw.githubusercontent.com/Frostywashere/Discordbot/main/assets/logo.png";
// ==================================================
// CHECK TOKEN
// ==================================================

if (
  !token ||
  token ===
    "PASTE_YOUR_BOT_TOKEN_HERE"
) {
  console.error(
    "Missing DISCORD_TOKEN in Railway Variables."
  );

  process.exit(1);
}

// ==================================================
// CREATE FOLDERS
// ==================================================

if (
  !fs.existsSync(
    transcriptsFolder
  )
) {
  fs.mkdirSync(
    transcriptsFolder,
    {
      recursive: true,
    }
  );
}

// ==================================================
// CREATE CLIENT
// ==================================================

const client =
  new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildPresences,
      GatewayIntentBits.GuildMembers,
    ],

    partials: [
      Partials.Channel,
    ],
  });

// ==================================================
// VANITY CUSTOM STATUS REWARDS
// ==================================================

const vanityText = "theslumsrp";
const vanityRewardRoleId = "1559019938860245113";
const vanityAnnouncementChannelId = "1564019100529983690";

// Only Discord custom statuses are exposed through the Presence API.
// Discord profile About Me/bio is not available through this API.
function hasVanityCustomStatus(presence) {
  return Boolean(presence?.activities?.some(activity =>
    activity.type === 4 &&
    typeof activity.state === "string" &&
    activity.state.toLowerCase().includes(vanityText)
  ));
}

const vanityUpdatesInProgress = new Set();

// Last vanity state handled per member. Without this, the bot re-announces
// the reward every time a member's presence changes.
const vanityLastState = new Map();

client.on("presenceUpdate", async (oldPresence, newPresence) => {
  if (!newPresence?.guild || !newPresence.userId) return;
  const key = `${newPresence.guild.id}:${newPresence.userId}`;
  if (vanityUpdatesInProgress.has(key)) return;

  // An offline/unknown presence is not proof the user removed their status.
  // Only remove when Discord provides a current, observable presence.
  if (newPresence.status === "offline" || !Array.isArray(newPresence.activities)) return;

  const qualifies = hasVanityCustomStatus(newPresence);
  if (vanityLastState.get(key) === qualifies) return;

  vanityUpdatesInProgress.add(key);
  try {
    const guild = newPresence.guild;
    const member = await guild.members
      .fetch({ user: newPresence.userId, force: true }) // force = up-to-date roles
      .catch(() => null);
    if (!member) return;
    if (member.user.bot) {
      vanityLastState.set(key, qualifies);
      return;
    }
    const role = await guild.roles.fetch(vanityRewardRoleId).catch(() => null);
    if (!role) {
      console.warn(`Vanity reward role ${vanityRewardRoleId} not found in ${guild.name}`);
      return;
    }

    const hasRole = member.roles.cache.has(role.id);
    if (qualifies && !hasRole) {
      await member.roles.add(role, "Added theslumsrp to Discord custom status");
      vanityLastState.set(key, true);
      const channel = await guild.channels.fetch(vanityAnnouncementChannelId).catch(() => null);
      if (channel?.isTextBased() && typeof channel.send === "function") {
        const announcement = new EmbedBuilder()
          .setColor(0xFF329B)
          .setTitle("💗 The Slums | Vanity Reward")
          .setDescription(`${member} added **${vanityText}** to their custom status!\n\nThank you for supporting **The Slums**!\nReward: ${role}`)
          .setTimestamp();
        await channel.send({ embeds: [announcement], allowedMentions: { parse: [] } })
          .catch(error => console.error("Vanity announcement failed:", error));
      } else {
        console.warn(`Vanity announcement channel ${vanityAnnouncementChannelId} unavailable`);
      }
      console.log(`Granted vanity reward to ${member.user.tag}`);
    } else if (!qualifies && hasRole) {
      await member.roles.remove(role, "Removed theslumsrp from Discord custom status");
      vanityLastState.set(key, false);
      const channel = await guild.channels.fetch(vanityAnnouncementChannelId).catch(() => null);
      if (channel?.isTextBased() && typeof channel.send === "function") {
        const announcement = new EmbedBuilder()
          .setColor(0xFF329B)
          .setTitle("💗 The Slums | Vanity Removed")
          .setDescription(`${member} removed **${vanityText}** from their custom status.\n\nThe ${role} reward role has been removed.`)
          .setTimestamp();
        await channel.send({ embeds: [announcement], allowedMentions: { parse: [] } })
          .catch(error => console.error("Vanity removal announcement failed:", error));
      } else {
        console.warn(`Vanity announcement channel ${vanityAnnouncementChannelId} unavailable`);
      }
      console.log(`Removed vanity reward from ${member.user.tag}`);
    } else {
      vanityLastState.set(key, qualifies);
    }
  } catch (error) {
    console.error(`Vanity reward update failed for ${key}:`, error);
  } finally {
    vanityUpdatesInProgress.delete(key);
  }
});

// ==================================================
// WELCOME MESSAGE
// ==================================================

let welcomeBackground = null;

async function downloadImage(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Image download failed (${response.status}): ${url}`);
  return canvasLib.loadImage(Buffer.from(await response.arrayBuffer()));
}

async function createWelcomeImage(member) {
  const width = 1000;
  const height = 480;
  const centerX = width / 2;
  const canvas = canvasLib.createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  if (!welcomeBackground) {
    const localBanner = path.join(assetsFolder, "banner.png");
    welcomeBackground = fs.existsSync(localBanner)
      ? await canvasLib.loadImage(fs.readFileSync(localBanner))
      : await downloadImage(bannerImage);
  }

  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, 28);
  ctx.clip();

  // Fill the image with the background without stretching it.
  const background = welcomeBackground;
  const scale = Math.max(width / background.width, height / background.height);
  const drawWidth = background.width * scale;
  const drawHeight = background.height * scale;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(background, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);

  // Darken it, mostly at the bottom, so the text is easy to read.
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, "rgba(0, 0, 0, 0.15)");
  shade.addColorStop(0.55, "rgba(0, 0, 0, 0.35)");
  shade.addColorStop(1, "rgba(0, 0, 0, 0.85)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  // Profile picture in a circle.
  const radius = 105;
  const avatarY = 170;
  const avatar = await downloadImage(
    member.user.displayAvatarURL({ extension: "png", size: 256 })
  );
  ctx.beginPath();
  ctx.arc(centerX, avatarY, radius + 7, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, avatarY, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(avatar, centerX - radius, avatarY - radius, radius * 2, radius * 2);
  ctx.restore();

  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
  ctx.shadowBlur = 10;

  // Shrink the text until long names fit.
  const title = `${member.user.username} has joined The Slums!`;
  let fontSize = 50;
  do {
    ctx.font = `${fontSize}px WelcomeBold`;
    fontSize -= 2;
  } while (ctx.measureText(title).width > width - 80 && fontSize > 20);
  ctx.fillText(title, centerX, 365);

  ctx.font = "30px WelcomeMedium";
  ctx.fillStyle = "#ffd1e8";
  ctx.fillText(`Member #${member.guild.memberCount}`, centerX, 415);

  return canvas.encode("png");
}

client.on(Events.GuildMemberAdd, async member => {
  if (member.user.bot) return;

  try {
    const channels = member.guild.channels.cache;
    const channel = welcomeChannelId
      ? channels.get(welcomeChannelId)
      : channels.find(c =>
          c.type === ChannelType.GuildText &&
          c.name.toLowerCase().includes("welcome")
        );

    if (!channel) {
      console.warn("Welcome channel not found. Set welcomeChannelId near the top of index.js.");
      return;
    }

    let image = bannerImage;
    if (canvasLib) {
      try {
        image = await createWelcomeImage(member);
      } catch (error) {
        console.error("Could not draw the welcome image, using the plain banner:", error);
      }
    }

    // Use the server's own emojis. If one is missing, use a normal emoji
    // so the message never shows broken text.
    const emojis = member.guild.emojis.cache;
    const logoEmoji =
      emojis.get(ticketEmojiId) ||
      emojis.find(emoji => emoji.name === ticketEmojiName) ||
      "💗";
    const checkEmoji =
      emojis.find(emoji => emoji.name === welcomeCheckEmojiName) ||
      "✅";

    await channel.send({
      content:
        `${logoEmoji} Hey ${member}, welcome to **The Slums**!\n` +
        `${checkEmoji} Purchase whitelist @ ${welcomeStoreText}`,
      files: [new AttachmentBuilder(image, { name: "welcome.png" })],
      allowedMentions: { users: [member.id] },
    });
  } catch (error) {
    console.error(
      "Welcome message failed. The bot needs View Channel, Send Messages and Attach Files in the welcome channel:",
      error
    );
  }
});

// ==================================================
// TICKET CATEGORIES
// ==================================================

const ticketCategories = [
  {
    label:
      "General Support",

    description:
      "Open a ticket in this category for General Support",

    value:
      "general_support",

    channelName:
      "ticket",

    categoryId:
      "1559020076643127296",
  },

  {
    label:
      "Player Report",

    description:
      "Open a ticket in this category to report a player for breaking server rules",

    value:
      "player_report",

    channelName:
      "ticket",

    categoryId:
      "1559020067331772528",
  },

  {
    label:
      "Donation Support",

    description:
      "Open a ticket in this category for Donation Support",

    value:
      "donation_ticket",

    channelName:
      "ticket",

    categoryId:
      "1559020069646893096",
  },

  {
    label:
      "Female Verification",

    description:
      "Open a ticket in this category to request verification for female roles and perks",

    value:
      "female_verification",

    channelName:
      "ticket",

    categoryId:
      "1559020071865548820",
  },

  {
    label:
      "Staff Reports",

    description:
      "Open a ticket in this category to report a staff member",

    value:
      "staff_reports",

    channelName:
      "ticket",

    categoryId:
      "1559020027427029133",
  },

  {
    label:
      "Ban Appeals",

    description:
      "Open a ticket in this category for a ban appeal or false ban",

    value:
      "ban_appeals",

    channelName:
      "ticket",

    categoryId:
      "1559019984875683870",
  },

  {
    label:
      "Contact a Developer",

    description:
      "Open a ticket to contact our development team about server issues",

    value:
      "contact_developer",

    channelName:
      "ticket",

    categoryId:
      "1559019989162401802",
  },

  {
    label:
      "Gang Support",

    description:
      "Open a ticket to get help with gang related issues",

    value:
      "gang_support",

    channelName:
      "ticket",

    categoryId:
      "1559371512203583508",
  },

  {
    label:
      "Clothing Development",

    description:
      "Open this ticket if you have any questions about clothing or need assistance with clothing-related matters.",

    value:
      "clothing_development",

    channelName:
      "ticket",

    categoryId:
      "1559020025774612581",
  },
];

// ==================================================
// SLASH COMMANDS
// ==================================================

const slashCommands = [

  // ----------------------------------------------
  // /DELETEROLES
  // ----------------------------------------------

  new SlashCommandBuilder()
    .setName("deleteroles")
    .setDescription("Delete all custom roles the bot is able to manage.")
    .addBooleanOption(
      option =>
        option
          .setName("confirm")
          .setDescription("Confirm that you want to delete the removable custom roles.")
          .setRequired(true)
    ),



  // ----------------------------------------------
  // /ADD
  // ----------------------------------------------

  new SlashCommandBuilder()
    .setName("add")
    .setDescription(
      "Add a user or role to this ticket."
    )

    .addUserOption(
      option =>
        option
          .setName("user")
          .setDescription(
            "The specific user to add."
          )
          .setRequired(false)
    )

    .addRoleOption(
      option =>
        option
          .setName("role")
          .setDescription(
            "The role to add."
          )
          .setRequired(false)
    ),

  // ----------------------------------------------
  // /REMOVE
  // ----------------------------------------------

  new SlashCommandBuilder()
    .setName("remove")
    .setDescription(
      "Remove a user or role from this ticket."
    )

    .addUserOption(
      option =>
        option
          .setName("user")
          .setDescription(
            "The specific user to remove."
          )
          .setRequired(false)
    )

    .addRoleOption(
      option =>
        option
          .setName("role")
          .setDescription(
            "The role to remove."
          )
          .setRequired(false)
    ),

  // /purge - clear messages in the current channel
  new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Clear messages in the current channel (staff only)."),

  // One /alert command: inactivity warning + auto-close.
  new SlashCommandBuilder()
    .setName("alert")
    .setDescription("Ping the ticket owner with an inactivity warning and auto-close if they do not reply.")
    .addIntegerOption(option =>
      option.setName("duration")
        .setDescription("How long they have to reply")
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(10080)
    )
    .addStringOption(option =>
      option.setName("unit")
        .setDescription("Time unit")
        .setRequired(true)
        .addChoices(
          { name: "Seconds", value: "seconds" },
          { name: "Minutes", value: "minutes" },
          { name: "Hours", value: "hours" }
        )
    ),

].map(
  command =>
    command.toJSON()
);

// ==================================================
// HELPER FUNCTIONS
// ==================================================

function findStaffRole(guild) {
  const roleById =
    guild.roles.cache.get(
      staffRoleId
    );

  if (roleById) {
    return roleById;
  }

  return guild.roles.cache.find(
    role =>
      role.name.toLowerCase() ===
      staffRoleName.toLowerCase()
  );
}

function isStaff(member) {
  if (!member) {
    return false;
  }

  return Boolean(
    member.roles.cache.has(
      staffRoleId
    ) ||
      member.roles.cache.some(
        role =>
          role.name.toLowerCase() ===
          staffRoleName.toLowerCase()
      )
  );
}

function isOwner(member) {
  if (!member) {
    return false;
  }

  if (!ownerId) {
    return member.permissions.has(
      PermissionFlagsBits.ManageGuild
    );
  }

  return (
    member.id ===
    ownerId
  );
}

function isTicketChannel(channel) {
  return Boolean(
    channel &&
      channel.type ===
        ChannelType.GuildText &&
      typeof channel.topic ===
        "string" &&
      channel.topic.startsWith(
        "ticket-owner:"
      )
  );
}

function safeFileName(name) {
  return name
    .replace(
      /[^a-zA-Z0-9-_]/g,
      "-"
    )
    .slice(0, 80);
}

function escapeHtml(text) {
  return String(text)
    .replace(
      /&/g,
      "&amp;"
    )
    .replace(
      /</g,
      "&lt;"
    )
    .replace(
      />/g,
      "&gt;"
    )
    .replace(
      /"/g,
      "&quot;"
    );
}

function randomTicketNumber() {
  return Math.floor(
    1000 +
      Math.random() *
        9000
  );
}

function getTicketInfo(channel) {
  const topic =
    channel?.topic || "";

  const ownerMatch =
    topic.match(
      /ticket-owner:(\d+)/
    );

  const typeMatch =
    topic.match(
      /ticket-type:([^|]+)/
    );

  return {
    ownerId:
      ownerMatch
        ? ownerMatch[1]
        : "Unknown",

    ticketType:
      typeMatch
        ? typeMatch[1]
        : "Unknown",
  };
}

// ==================================================
// WL STICKY MESSAGE
// ==================================================

// Channels linked in the message.
const ticketsChannelId = "1559414859777581136";
const reactionRolesChannelId = "1586533737586491463";

// Color of the bar on the left (dark pink).
const stickyColor = 0x7A1547;

// Edit this text to change the message that stays at the bottom of the WL channel.
const stickyTitle = "## 🌸 The Slums Whitelist";

const stickySections = [
  [
    "### 🔑 Get your role",
    "> Type `WL` in this channel.",
    "> You'll get the **Allowlisted** role right away.",
  ],
  [
    "### 📌 Good to know",
    `> • Your Discord account must be at least ${minAccountAgeDays} days old and have a profile picture`,
    "> • You only need to do this once",
    "> • Please be patient and don't spam or ping staff",
    "> • Already whitelisted? The bot will tell you",
  ],
  [
    "### 🔗 Quick links",
    `> 🎀 <#${ticketsChannelId}> Request **Female Verification**`,
    `> 🎭 <#${reactionRolesChannelId}> Pick up your **Reaction Roles**`,
  ],
];

// Uses logo.png for the top right, or the banner until logo.png is uploaded.
let stickyLogo = null;

async function findStickyLogo() {
  if (stickyLogo) return stickyLogo;
  try {
    const response = await fetch(logoImage, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      stickyLogo = logoImage;
      return stickyLogo;
    }
  } catch {
    // Use the banner this time and check again on the next message.
  }
  return bannerImage;
}

function createStickyContainer(logo) {
  const container = new ContainerBuilder()
    .setAccentColor(stickyColor)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(stickyTitle))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(logo))
    );

  for (const lines of stickySections) {
    container
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join("\n")));
  }

  return container.addMediaGalleryComponents(
    new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(bannerImage))
  );
}

// Finds the bot's own WL message, including the older versions of it.
function isStickyMessage(message) {
  return (
    message.author.id === client.user.id &&
    (message.components?.some(component => component.type === ComponentType.Container) ||
      message.embeds?.[0]?.title === "FREE WHITELIST ☑️" ||
      message.content.startsWith("**FREE WHITELIST**"))
  );
}

// Short wait so several messages in a row only move the sticky once.
const stickyDelayMs = 1500;

let stickyTimer = null;
let stickyRunning = false;
let stickyQueued = false;
let stickyMessage = null;
let stickySearched = false;

function scheduleSticky() {
  if (stickyTimer) return;
  stickyTimer = setTimeout(() => {
    stickyTimer = null;
    moveSticky();
  }, stickyDelayMs);
}

async function moveSticky() {
  if (stickyRunning) {
    stickyQueued = true;
    return;
  }

  stickyRunning = true;
  try {
    const channel = await client.channels.fetch(channelId);

    // After a restart, find the sticky the bot posted last time.
    let oldMessages = stickyMessage ? [stickyMessage] : [];
    if (!stickySearched) {
      const recent = await channel.messages.fetch({ limit: 100 });
      oldMessages = [...recent.values()].filter(isStickyMessage);
      stickySearched = true;
    }

    // Post the new one first so the channel is never left without it.
    stickyMessage = await channel.send({
      components: [createStickyContainer(await findStickyLogo())],
      allowedMentions: { parse: [] },
      flags: [MessageFlags.IsComponentsV2, MessageFlags.SuppressNotifications],
    });

    for (const message of oldMessages) {
      await message.delete().catch(() => {});
    }
  } catch (error) {
    console.error(
      "WL sticky message failed. The bot needs View Channel, Send Messages and Read Message History in the WL channel:",
      error
    );
  } finally {
    stickyRunning = false;
    if (stickyQueued) {
      stickyQueued = false;
      scheduleSticky();
    }
  }
}

// ==================================================
// FETCH ALL MESSAGES
// ==================================================

async function fetchAllMessages(
  channel
) {
  const messages = [];

  let before;

  while (true) {

    const batch =
      await channel.messages.fetch({
        limit: 100,

        ...(before
          ? {
              before,
            }
          : {}),
      });

    if (!batch.size) {
      break;
    }

    messages.push(
      ...batch.values()
    );

    if (
      batch.size <
      100
    ) {
      break;
    }

    before =
      batch.last().id;
  }

  return messages.sort(
    (a, b) =>
      a.createdTimestamp -
      b.createdTimestamp
  );
}

// ==================================================
// CREATE TRANSCRIPT
// ==================================================

async function createTranscript(
  channel,
  closedBy = "Unknown"
) {

  const messages =
    await fetchAllMessages(
      channel
    );

  const guildName =
    channel.guild?.name ||
    "Discord Server";

  const {
    ownerId,
    ticketType,
  } =
    getTicketInfo(
      channel
    );

  let ownerTag =
    ownerId;

  if (
    ownerId !==
    "Unknown"
  ) {

    const ownerMember =
      await channel.guild.members
        .fetch(
          ownerId
        )
        .catch(
          () => null
        );

    if (ownerMember) {
      ownerTag =
        ownerMember.user.tag;
    }
  }

  const transcriptId =
    crypto.randomUUID();

  // ==================================================
  // TXT TRANSCRIPT
  // ==================================================

  const txtContent =
    messages
      .map(
        message => {

          const timestamp =
            new Date(
              message.createdTimestamp
            ).toLocaleString();

          const author =
            message.author?.tag ||
            message.author?.username ||
            "Unknown";

          let content =
            message.content ||
            "[No text content]";

          if (
            message.attachments &&
            message.attachments.size
          ) {

            content +=
              "\nAttachments:\n" +
              Array.from(
                message.attachments.values()
              )
                .map(
                  attachment =>
                    `${
                      attachment.name ||
                      "Attachment"
                    }\n${
                      attachment.url
                    }`
                )
                .join("\n");
          }

          return (
            `[${timestamp}] ${author}\n` +
            `${content}\n`
          );
        }
      )
      .join(
        "\n----------------------------------------\n\n"
      );

  const now =
    new Date();

  const txtFileName =
    `${safeFileName(
      channel.name
    )}-${transcriptId}.txt`;

  const htmlFileName =
    `${transcriptId}.html`;

  const txtPath =
    path.join(
      transcriptsFolder,
      txtFileName
    );

  const htmlPath =
    path.join(
      transcriptsFolder,
      htmlFileName
    );

  fs.writeFileSync(
    txtPath,
    txtContent || "No messages found.",
    "utf8"
  );

  // ==================================================
  // HTML MESSAGE HISTORY
  // ==================================================

  const messageHtml =
    messages
      .map(
        message => {

          const timestamp =
            new Date(
              message.createdTimestamp
            ).toLocaleString();

          const author =
            escapeHtml(
              message.author?.tag ||
                message.author?.username ||
                "Unknown"
            );

          const avatar =
            message.author?.displayAvatarURL({
              extension: "png",
              size: 64,
            }) || "";

          const content =
            escapeHtml(
              message.content ||
                ""
            ).replace(
              /\n/g,
              "<br>"
            );

          const attachments =
            Array.from(
              message.attachments.values()
            )
              .map(
                attachment =>
                  `<div class="attachment">
                    <a href="${escapeHtml(
                      attachment.url
                    )}" target="_blank">
                      ${escapeHtml(
                        attachment.name ||
                          attachment.url
                      )}
                    </a>
                  </div>`
              )
              .join("");

          return `
            <div class="message">

              <img
                class="avatar"
                src="${escapeHtml(
                  avatar
                )}"
                alt="avatar"
              >

              <div class="message-body">

                <div class="message-header">

                  <strong>
                    ${author}
                  </strong>

                  <span>
                    ${escapeHtml(
                      timestamp
                    )}
                  </span>

                </div>

                <div class="content">

                  ${
                    content ||
                    "<i>No text content</i>"
                  }

                </div>

                ${attachments}

              </div>

            </div>
          `;
        }
      )
      .join("\n");

  // ==================================================
  // HTML PAGE
  // ==================================================

  const html =
`<!DOCTYPE html>

<html lang="en">

<head>

<meta charset="UTF-8">

<meta
  name="viewport"
  content="width=device-width, initial-scale=1.0"
>

<title>
The Slums - ${escapeHtml(
  channel.name
)}
</title>

<style>

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 24px;
  background: #111318;
  color: #e7e9ee;
  font-family:
    Arial,
    Helvetica,
    sans-serif;
}

.container {
  max-width: 1000px;
  margin: 0 auto;
}

.header {
  background: #191c24;
  border: 1px solid #2b2f3a;
  border-left: 4px solid #FF329B;
  border-radius: 12px;
  padding: 22px;
  margin-bottom: 16px;
}

.logo {
  font-size: 24px;
  font-weight: 700;
  margin-bottom: 5px;
}

.subtitle {
  color: #9ca3af;
  margin-bottom: 20px;
}

.info {
  display: grid;
  grid-template-columns:
    repeat(
      auto-fit,
      minmax(210px, 1fr)
    );
  gap: 10px;
}

.info-box {
  background: #12151b;
  border: 1px solid #2b2f3a;
  border-radius: 8px;
  padding: 12px;
}

.info-title {
  font-size: 11px;
  color: #8c94a3;
  text-transform: uppercase;
  margin-bottom: 5px;
}

.info-value {
  font-size: 14px;
  font-weight: 700;
  color: #ffffff;
}

.message {
  display: flex;
  gap: 12px;
  background: #181b22;
  border-bottom: 1px solid #272b35;
  padding: 15px;
}

.avatar {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: #2a2e38;
  flex-shrink: 0;
}

.message-body {
  flex: 1;
  min-width: 0;
}

.message-header {
  display: flex;
  gap: 10px;
  align-items: baseline;
  margin-bottom: 6px;
}

.message-header strong {
  color: #ffffff;
}

.message-header span {
  color: #7f8795;
  font-size: 12px;
}

.content {
  line-height: 1.55;
  word-break: break-word;
}

.attachment {
  margin-top: 8px;
}

.attachment a {
  color: #66aaff;
}

.footer {
  text-align: center;
  color: #737b89;
  margin-top: 20px;
  font-size: 12px;
}

</style>

</head>

<body>

<div class="container">

  <div class="header">

    <div class="logo">
      The Slums Ticket Transcript
    </div>

    <div class="subtitle">
      ${escapeHtml(
        channel.name
      )}
    </div>

    <div class="info">

      <div class="info-box">

        <div class="info-title">
          Ticket
        </div>

        <div class="info-value">
          #${escapeHtml(
            channel.name
          )}
        </div>

      </div>

      <div class="info-box">

        <div class="info-title">
          Ticket Type
        </div>

        <div class="info-value">
          ${escapeHtml(
            ticketType
          )}
        </div>

      </div>

      <div class="info-box">

        <div class="info-title">
          Ticket Owner
        </div>

        <div class="info-value">
          ${escapeHtml(
            ownerTag
          )}
        </div>

      </div>

      <div class="info-box">

        <div class="info-title">
          Messages
        </div>

        <div class="info-value">
          ${messages.length}
        </div>

      </div>

      <div class="info-box">

        <div class="info-title">
          Saved By
        </div>

        <div class="info-value">
          ${escapeHtml(
            closedBy
          )}
        </div>

      </div>

      <div class="info-box">

        <div class="info-title">
          Saved
        </div>

        <div class="info-value">
          ${escapeHtml(
            now.toLocaleString()
          )}
        </div>

      </div>

    </div>

  </div>

  ${
    messageHtml ||
    `
      <div class="header">
        No messages found.
      </div>
    `
  }

  <div class="footer">
    The Slums RP • Support
  </div>

</div>

</body>

</html>`;

  fs.writeFileSync(
    htmlPath,
    html,
    "utf8"
  );

  const participantCounts = new Map();
  for (const message of messages) {
    if (!message.author || message.author.bot) continue;
    const key = message.author.id;
    const current = participantCounts.get(key) || {
      id: key,
      tag: message.author.tag || message.author.username || key,
      count: 0,
    };
    current.count += 1;
    participantCounts.set(key, current);
  }

  return {
    id: transcriptId,
    txtPath,
    htmlPath,
    ownerId,
    ownerTag,
    ticketType,
    guildName,
    closedBy,
    channelName: channel.name,
    totalMessages: messages.length,
    participants: Array.from(participantCounts.values()).sort((a, b) => b.count - a.count),
  };
}

// ==================================================
// SEND TRANSCRIPT
// ==================================================

async function sendTranscript(
  guild,
  transcriptData
) {

  const transcriptChannel =
    guild.channels.cache.get(
      transcriptChannelId
    );

  if (
    !transcriptChannel
  ) {
    throw new Error(
      "Transcript channel not found."
    );
  }

  const transcriptEmbed =
    new EmbedBuilder()
      .setColor(
        0xFF329B
      )

      .setTitle(
        "Ticket Transcript"
      )

      .addFields(

        {
          name:
            "Ticket",

          value:
            `#${transcriptData.channelName || "ticket"}`,

          inline:
            true,
        },

        {
          name:
            "Ticket Type",

          value:
            transcriptData.ticketType ||
            "Unknown",

          inline:
            true,
        },

        {
          name:
            "Ticket Owner",

          value:
            transcriptData.ownerTag ||
            "Unknown",

          inline:
            true,
        }
      )

      .setFooter({
        text:
          "The Slums RP • Support",
      })

      .setTimestamp();

  const components =
    [];

  if (
    publicUrl
  ) {

    const directLink =
      `${publicUrl}/transcript/${transcriptData.id}`;

    const row =
      new ActionRowBuilder()
        .addComponents(

          new ButtonBuilder()
            .setLabel(
              "Direct Link"
            )

            .setStyle(
              ButtonStyle.Link
            )

            .setURL(
              directLink
            )

            .setEmoji(
              "↗️"
            )
        );

    components.push(
      row
    );
  }

  await transcriptChannel.send({
    embeds: [
      transcriptEmbed,
    ],

    components,

    files: [
      transcriptData.txtPath,
    ],
  });

  return true;
}

// DM the ticket owner a closure summary after the transcript is saved.
async function sendTicketClosedDM(guild, transcriptData, closeReason = "Ticket closed") {
  if (!transcriptData?.ownerId || transcriptData.ownerId === "Unknown") return false;

  const owner = await guild.members.fetch(transcriptData.ownerId).catch(() => null);
  if (!owner) return false;

  const embed = new EmbedBuilder()
    .setColor(0xFF329B)
    .setTitle("Ticket Closed")
    .setDescription(`Your ticket in **${transcriptData.guildName || guild.name}** has been closed.`)
    .addFields(
      {
        name: "📋 Ticket Details",
        value: `**Category:** ${transcriptData.ticketType || "Support"}\n**Close Reason:** ${closeReason}\n**Closed By:** ${transcriptData.closedBy || "Staff"}\n**Total Messages:** ${transcriptData.totalMessages ?? "Unknown"}`,
      },
      {
        name: "👥 Participants",
        value: (transcriptData.participants || []).slice(0, 10).map(p => `**${p.tag}** — ${p.count} message${p.count === 1 ? "" : "s"}`).join("\n") || "No messages recorded.",
      }
    )
    .setFooter({ text: "The Slums RP • Support" })
    .setTimestamp();

  const components = [];
  if (publicUrl && transcriptData.id) {
    const transcriptUrl = `${publicUrl}/transcript/${transcriptData.id}`;
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setLabel("View Transcript").setStyle(ButtonStyle.Link).setURL(transcriptUrl)
    ));
  }

  await owner.send({ embeds: [embed], components }).catch(error => {
    console.warn(`Could not DM ticket closure summary to ${transcriptData.ownerId}: ${error.message}`);
  });
  return true;
}

// ==================================================
// PURGE CHANNEL
// ==================================================

async function purgeChannel(
  channel
) {

  let deletedCount =
    0;

  let before;

  while (true) {

    const batch =
      await channel.messages.fetch({
        limit: 100,

        // Move past handled messages so an undeletable one can't loop forever.
        ...(before
          ? {
              before,
            }
          : {}),
      });

    if (!batch.size) {
      break;
    }

    before =
      batch.last().id;

    const recent =
      batch.filter(
        message =>
          Date.now() -
            message.createdTimestamp <
          14 *
            24 *
            60 *
            60 *
            1000
      );

    const old =
      batch.filter(
        message =>
          Date.now() -
            message.createdTimestamp >=
          14 *
            24 *
            60 *
            60 *
            1000
      );

    if (recent.size) {

      const deleted =
        await channel.bulkDelete(
          recent,
          true
        );

      deletedCount +=
        deleted.size;
    }

    for (
      const message
      of old.values()
    ) {

      const deleted =
        await message
          .delete()
          .then(
            () => true
          )
          .catch(
            () => false
          );

      if (deleted) {
        deletedCount++;
      }
    }

    if (
      batch.size <
      100
    ) {
      break;
    }
  }

  // A purge also removes the WL sticky, so put it back.
  if (channel.id === channelId) {
    scheduleSticky();
  }

  return deletedCount;
}

// ==================================================
// CREATE TICKET PANEL
// ==================================================

function createTicketPanel() {

  const embed =
    new EmbedBuilder()

      .setColor(
        0xff329b
      )

      .setTitle(
        "The Slums Support Tickets"
      )

      .setDescription(

        "Welcome to The Slums Support. To ensure your issue is handled as quickly as possible, please select the most relevant category below.\n\n" +

        "Our staff team will respond as soon as possible — please be patient and provide clear, detailed information so we can assist you efficiently.\n\n" +

        "*If you are found spamming tickets/abusing our ticket system — You will be banned.*"
      )

      .setImage(ticketPanelImage);

  const menu =
    new StringSelectMenuBuilder()

      .setCustomId(
        "ticket_category"
      )

      .setPlaceholder(
        "Press here to open a ticket."
      )

      .addOptions(

        ticketCategories.map(
          ticket => ({

            label:
              ticket.label,

            description:
              ticket.description.slice(0, 100),

            value:
              ticket.value,

            emoji: { id: ticketEmojiId, name: ticketEmojiName },

          })
        )
      );

  const row =
    new ActionRowBuilder()
      .addComponents(
        menu
      );

  return {
    embed,
    row,
  };
}

// ==================================================
// WEB SERVER
// ==================================================

const port =
  process.env.PORT || 3000;

const server =
  http.createServer(
    (req, res) => {

      try {

        const requestUrl =
          new URL(
            req.url,
            `http://localhost:${port}`
          );

        // ----------------------------------------------
        // TRANSCRIPT PAGE
        // ----------------------------------------------

        if (
          requestUrl.pathname.startsWith(
            "/transcript/"
          )
        ) {

          const transcriptId =
            requestUrl.pathname
              .split("/")
              .filter(Boolean)
              .pop();

          if (
            !transcriptId ||
            !/^[a-f0-9-]+$/i.test(
              transcriptId
            )
          ) {

            res.writeHead(
              400,
              {
                "Content-Type":
                  "text/plain; charset=utf-8",
              }
            );

            res.end(
              "Invalid transcript."
            );

            return;
          }

          const filePath =
            path.join(
              transcriptsFolder,
              `${transcriptId}.html`
            );

          if (
            !fs.existsSync(
              filePath
            )
          ) {

            res.writeHead(
              404,
              {
                "Content-Type":
                  "text/plain; charset=utf-8",
              }
            );

            res.end(
              "Transcript not found."
            );

            return;
          }

          const html =
            fs.readFileSync(
              filePath,
              "utf8"
            );

          res.writeHead(
            200,
            {
              "Content-Type":
                "text/html; charset=utf-8",
            }
          );

          res.end(
            html
          );

          return;
        }

        // ----------------------------------------------
        // HOME PAGE
        // ----------------------------------------------

        res.writeHead(
          200,
          {
            "Content-Type":
              "text/plain; charset=utf-8",
          }
        );

        res.end(
          "The Slums transcript server is online."
        );

      } catch (error) {

        console.error(
          "Web server error:",
          error
        );

        res.writeHead(
          500,
          {
            "Content-Type":
              "text/plain; charset=utf-8",
          }
        );

        res.end(
          "Internal server error."
        );
      }
    }
  );

server.listen(
  port,
  "0.0.0.0",
  () => {

    console.log(
      `Transcript web server listening on port ${port}`
    );

    if (publicUrl) {

      console.log(
        `Public transcript URL: ${publicUrl}`
      );

    } else {

      console.log(
        "PUBLIC_URL is not configured."
      );
    }
  }
);

// ==================================================
// BOT READY
// ==================================================

client.once(
  Events.ClientReady,
  async () => {

    console.log(
      `Logged in as ${client.user.tag}`
    );

    console.log(
      `WL channel: ${channelId}`
    );

    console.log(
      `WL trigger: WL`
    );

    console.log(
      `Allowlisted role: ${roleName}`
    );

    console.log(
      `Remove role: ${removeRoleName}`
    );

    console.log(
      `Staff role ID: ${staffRoleId}`
    );

    console.log(
      `Ticket panel command: ${ticketPanelCommand}`
    );

    console.log(
      `Alert command: ${alertCommand}`
    );

    console.log(
      `Purge command: ${purgeCommand}`
    );

    console.log(
      `Transcript channel: ${transcriptChannelId}`
    );

    // Post the WL info message on startup.
    scheduleSticky();

    // ==================================================
    // REGISTER SLASH COMMANDS
    // ==================================================

    for (
      const guild
      of client.guilds.cache.values()
    ) {

      try {

        await guild.commands.set(
          slashCommands
        );

        console.log(
          `Registered slash commands (including /alert) in ${guild.name}`
        );

      } catch (error) {

        console.error(
          `Could not register slash commands in ${guild.name}:`,
          error
        );
      }
    }
  }
);

// ==================================================
// MESSAGE CREATE
// ==================================================

client.on(
  "messageCreate",
  async message => {

    // ----------------------------------------------
    // IGNORE BOTS
    // ----------------------------------------------

    if (
      message.author.bot
    ) {
      return;
    }

    // ----------------------------------------------
    // IGNORE DMS
    // ----------------------------------------------

    if (
      !message.guild
    ) {
      return;
    }

    // Keep the info message at the bottom of the WL channel.
    if (message.channelId === channelId) {
      scheduleSticky();
    }

    // A ticket owner's reply cancels the active inactivity countdown.
    if (isTicketChannel(message.channel)) {
      const timerInfo = inactivityTimers.get(message.channel.id);
      if (timerInfo && message.author.id === timerInfo.ownerId) {
        clearTimeout(timerInfo.timeout);
        inactivityTimers.delete(message.channel.id);
        message.channel.send("✅ The inactivity alert was cancelled because the ticket owner replied.").catch(() => {});
      }
    }

    try {

      const content =
        message.content.trim();

      const lowerContent =
        content.toLowerCase();

      // ==================================================
      // .PURGE
      // ==================================================

      if (
        lowerContent ===
        purgeCommand
      ) {

        if (
          !isStaff(
            message.member
          )
        ) {

          await message.reply(
            "❌ Only staff can use `.purge`."
          );

          return;
        }

        if (
          message.channel.type !==
          ChannelType.GuildText
        ) {
          return;
        }

        try {

          await message
            .delete()
            .catch(
              () => {}
            );

          const deletedCount =
            await purgeChannel(
              message.channel
            );

          const confirmation =
            await message.channel.send(
              `🧹 Chat cleared. Deleted **${deletedCount}** message${
                deletedCount === 1
                  ? ""
                  : "s"
              }.`
            );

          setTimeout(
            () => {

              confirmation
                .delete()
                .catch(
                  () => {}
                );

            },
            4000
          );

        } catch (error) {

          console.error(
            "Purge error:",
            error
          );

          await message.channel
            .send(
              "❌ I couldn't clear this chat. Make sure the bot has **Manage Messages** permission."
            )
            .catch(
              () => {}
            );
        }

        return;
      }

      // ==================================================
      // $TICKETPANEL
      // ==================================================

      if (
        lowerContent ===
        ticketPanelCommand.toLowerCase()
      ) {

        if (
          !isOwner(
            message.member
          )
        ) {

          await message.reply(
            "❌ Only the bot owner can use `$ticketpanel`."
          );

          return;
        }

        const {
          embed,
          row,
        } =
          createTicketPanel();

        await message.channel.send({

          embeds: [
            embed,
          ],

          components: [
            row,
          ],

        });

        await message
          .delete()
          .catch(
            () => {}
          );

        return;
      }

      // ==================================================
      // TICKET COMMANDS
      // ==================================================

      const command =
        lowerContent
          .split(/\s+/)[0];

      if (
        [
          "$close",
          "$transcript",
          "$delete",
          "$rename",
        ].includes(
          command
        )
      ) {

        // ----------------------------------------------
        // TICKET CHECK
        // ----------------------------------------------

        if (
          !isTicketChannel(
            message.channel
          )
        ) {

          await message.reply(
            "❌ This command can only be used inside a ticket."
          );

          return;
        }

        // ----------------------------------------------
        // STAFF CHECK
        // ----------------------------------------------

        if (
          !isStaff(
            message.member
          )
        ) {

          await message.reply(
            "❌ Only staff can use this ticket command."
          );

          return;
        }

        // ==================================================
        // $TRANSCRIPT
        // ==================================================

        if (
          command ===
          "$transcript"
        ) {

          const transcriptData =
            await createTranscript(
              message.channel,
              message.author.tag
            );

          await sendTranscript(
            message.guild,
            transcriptData
          );

          await message.reply(
            "✅ Transcript sent."
          );

          return;
        }

        // $RENAME
        // ==================================================

        if (
          command ===
          "$rename"
        ) {

          const newName =
            content
              .slice(
                "$rename".length
              )
              .trim();

          if (
            !newName
          ) {

            await message.reply(
              "❌ Usage: `$rename new-ticket-name`"
            );

            return;
          }

          const cleanName =
            newName
              .toLowerCase()
              .replace(
                /\s+/g,
                "-"
              )
              .replace(
                /[^a-z0-9-_]/g,
                ""
              )
              .replace(
                /-+/g,
                "-"
              )
              .replace(
                /^-+|-+$/g,
                ""
              )
              .slice(
                0,
                90
              );

          if (
            !cleanName
          ) {

            await message.reply(
              "❌ Please enter a valid ticket name."
            );

            return;
          }

          try {

            const oldName =
              message.channel.name;

            await message.channel.setName(
              cleanName,
              `Ticket renamed by ${message.author.tag}`
            );

            await message.reply(
              `✅ Ticket renamed from **${oldName}** to **${cleanName}**.`
            );

          } catch (error) {

            console.error(
              "Rename error:",
              error
            );

            await message.reply(
              "❌ I couldn't rename this ticket. Make sure the bot has **Manage Channels** permission."
            );
          }

          return;
        }

        // ==================================================
        // $CLOSE
        // ==================================================

        if (
          command ===
          "$close"
        ) {

          const transcriptData =
            await createTranscript(
              message.channel,
              message.author.tag
            );

          await sendTranscript(
            message.guild,
            transcriptData
          );

          await sendTicketClosedDM(
            message.guild,
            transcriptData,
            "Closed by staff using the close command"
          );

          await message.reply(
            "🔒 Transcript saved. This ticket will close in 3 seconds."
          );

          setTimeout(
            async () => {

              await message.channel
                .delete(
                  "Ticket closed by staff using $close"
                )
                .catch(
                  () => {}
                );

            },
            3000
          );

          return;
        }

        // ==================================================
        // $DELETE
        // ==================================================

        if (
          command ===
          "$delete"
        ) {

          await message.reply(
            "🗑️ This ticket will be deleted without saving a transcript."
          );

          setTimeout(
            async () => {

              await message.channel
                .delete(
                  "Ticket deleted by staff using $delete"
                )
                .catch(
                  () => {}
                );

            },
            1500
          );

          return;
        }
      }

      // ==================================================
      // WL SYSTEM
      // ==================================================

      if (
        message.channelId !==
        channelId
      ) {
        return;
      }

      if (
        lowerContent !==
        "wl"
      ) {
        return;
      }

      // ----------------------------------------------
      // FIND ALLOWLISTED
      // ----------------------------------------------

      const role =
        message.guild.roles.cache.get(allowlistedRoleId) ||
        message.guild.roles.cache.find(
          r => r.name.toLowerCase() === roleName.toLowerCase()
        );

      if (!role) {
        console.error(
          `Allowlisted role was not found. Tried ID ${allowlistedRoleId} and name "${roleName}". ` +
          `Check that this role ID belongs to this server and that the bot can view roles.`
        );
        return;
      }

      // ----------------------------------------------
      // GIVE ALLOWLISTED
      // ----------------------------------------------

      if (message.member.roles.cache.has(role.id)) {
        // Tell them, then clean up so the channel stays tidy.
        const notice = await message
          .reply("✅ You're already whitelisted!")
          .catch(() => null);
        if (notice) {
          setTimeout(() => notice.delete().catch(() => {}), 8000);
        }
      } else {
        // Block accounts that are too new or have no profile picture.
        const problems = [];

        const allowedAt =
          message.author.createdTimestamp + minAccountAgeDays * 24 * 60 * 60 * 1000;
        if (Date.now() < allowedAt) {
          problems.push(
            `Your Discord account must be at least **${minAccountAgeDays} days old**. ` +
            `You can try again on <t:${Math.ceil(allowedAt / 1000)}:f>.`
          );
        }

        // No avatar means they still have Discord's default picture.
        if (!message.author.avatar && !message.member.avatar) {
          problems.push(
            "You need a **profile picture**. Add one to your Discord account, then type `WL` again."
          );
        }

        if (problems.length) {
          await message.react("❌").catch(() => {});
          const notice = await message
            .reply(
              "❌ You can't get whitelisted yet:\n" +
              problems.map(problem => `• ${problem}`).join("\n")
            )
            .catch(() => null);
          if (notice) {
            setTimeout(() => notice.delete().catch(() => {}), 20000);
          }
          return;
        }

        await message.member.roles.add(
          role,
          "Member said WL in the allowlist channel."
        );
      }

      // Checkmark = the role was given.
      await message
        .react("✅")
        .catch(
          error =>
            console.error(
              "Could not react to WL message. The bot needs Add Reactions and Read Message History:",
              error
            )
        );

      // ----------------------------------------------
      // FIND NON WHITELISTED
      // ----------------------------------------------

      const removeRole =
        message.guild.roles.cache.get(nonWhitelistedRoleId) ||
        message.guild.roles.cache.find(
          r => r.name.toLowerCase() === removeRoleName.toLowerCase()
        );

      // ----------------------------------------------
      // REMOVE NON WHITELISTED
      // ----------------------------------------------

      if (
        removeRole &&
        removeRole.id !==
          role.id &&
        message.member.roles.cache.has(
          removeRole.id
        )
      ) {

        await message.member.roles.remove(
          removeRole,
          "Member was given the Allowlisted role."
        );
      }

      // ----------------------------------------------
      // NO WL DM OR PUBLIC REPLY (the checkmark is the reply)
      // ----------------------------------------------

    } catch (error) {

      console.error(
        "Message handling error:",
        error
      );

      // Tell the user when a command failed instead of staying silent.
      if (
        /^\$(close|transcript|delete|rename|ticketpanel)\b/i.test(
          message.content.trim()
        )
      ) {
        await message.channel
          .send(
            "❌ Something went wrong. Check the bot console for the error."
          )
          .catch(
            () => {}
          );
      }
    }
  }
);

// ==================================================
// INACTIVITY ALERT TIMERS
// ==================================================

// Timers are in memory; restarting the bot cancels active countdowns.
const inactivityTimers = new Map();

// Node timers overflow above this (about 24.8 days) and fire immediately.
const maxTimerMs = 2147483647;

// Users whose ticket is being created right now (blocks double tickets).
const ticketsBeingCreated = new Set();

client.on(Events.ChannelDelete, channel => {
  const timerInfo = inactivityTimers.get(channel.id);
  if (timerInfo) {
    clearTimeout(timerInfo.timeout);
    inactivityTimers.delete(channel.id);
  }
});

// ==================================================
// INTERACTIONS
// ==================================================

client.on(
  "interactionCreate",
  async interaction => {

    try {

      // ==================================================
      // /ALERT - TICKET INACTIVITY WARNING
      // ==================================================

      if (interaction.isChatInputCommand() && interaction.commandName === "alert") {
        const channel = interaction.channel;
        if (!isTicketChannel(channel)) {
          await interaction.reply({ content: "❌ Use `/alert` inside a ticket channel.", ephemeral: true });
          return;
        }
        if (!isStaff(interaction.member)) {
          await interaction.reply({ content: "❌ Only staff can use `/alert`.", ephemeral: true });
          return;
        }
        const { ownerId: ticketOwnerId } = getTicketInfo(channel);
        if (!ticketOwnerId || ticketOwnerId === "Unknown") {
          await interaction.reply({ content: "❌ I couldn't identify the ticket owner.", ephemeral: true });
          return;
        }
        const duration = interaction.options.getInteger("duration", true);
        const unit = interaction.options.getString("unit", true);
        const multiplier = unit === "hours" ? 3600000 : unit === "minutes" ? 60000 : 1000;
        const durationMs = duration * multiplier;
        const readableDuration = `${duration} ${unit.replace(/s$/, "")}${duration === 1 ? "" : "s"}`;
        if (durationMs > maxTimerMs) {
          await interaction.reply({ content: "❌ That is too long. The maximum is **596 hours** (about 24 days).", ephemeral: true });
          return;
        }
        await interaction.deferReply({ ephemeral: true });
        const ownerMember = await interaction.guild.members.fetch(ticketOwnerId).catch(() => null);
        if (!ownerMember) {
          await interaction.editReply({ content: "❌ I couldn't find the ticket owner in this server." });
          return;
        }
        const warningEmbed = new EmbedBuilder()
          .setColor(0xFF329B)
          .setTitle("⏳ Ticket Inactivity Warning")
          .setDescription(`This ticket has been inactive and will be automatically closed in **${readableDuration}** if no response is received.\n\nIf you respond here before the time runs out, the automatic closure will be cancelled.`)
          .setTimestamp();
        try {
          await channel.send({
            content: `${ownerMember}`,
            embeds: [warningEmbed],
            allowedMentions: { users: [ticketOwnerId] },
          });
        } catch (error) {
          console.error("Could not send inactivity warning:", error);
          await interaction.editReply({ content: "❌ I couldn't send the warning in this ticket, so no timer was started." });
          return;
        }
        const previousTimer = inactivityTimers.get(channel.id);
        if (previousTimer) clearTimeout(previousTimer.timeout);
        const timeout = setTimeout(async () => {
          inactivityTimers.delete(channel.id);
          try {
            const liveChannel = await interaction.guild.channels.fetch(channel.id).catch(() => null);
            if (!liveChannel || !isTicketChannel(liveChannel)) return;
            const transcriptData = await createTranscript(liveChannel, "Automatic inactivity closure");
            await sendTranscript(interaction.guild, transcriptData);
            await sendTicketClosedDM(interaction.guild, transcriptData, "Automatically closed after the inactivity alert expired with no reply");
            await liveChannel.delete("Automatically closed after ticket inactivity alert expired.");
          } catch (error) {
            console.error("Automatic inactivity closure failed:", error);
          }
        }, durationMs);
        inactivityTimers.set(channel.id, { ownerId: ticketOwnerId, timeout });
        await interaction.editReply({ content: `✅ ${ownerMember} was pinged with an inactivity warning. The ticket will be saved and closed in ${readableDuration} unless they reply.` });
        return;
      }

      // ==================================================
      // /PURGE - STAFF ONLY
      // ==================================================

      if (interaction.isChatInputCommand() && interaction.commandName === "purge") {
        if (!interaction.inGuild() || !interaction.channel || interaction.channel.type !== ChannelType.GuildText) {
          await interaction.reply({ content: "❌ Use `/purge` in a server text channel.", ephemeral: true });
          return;
        }
        if (!isStaff(interaction.member)) {
          await interaction.reply({ content: "❌ Only staff can use `/purge`.", ephemeral: true });
          return;
        }
        if (!interaction.channel.permissionsFor(interaction.guild.members.me)?.has(PermissionFlagsBits.ManageMessages)) {
          await interaction.reply({ content: "❌ I need **Manage Messages** permission in this channel to purge messages.", ephemeral: true });
          return;
        }

        await interaction.deferReply({ ephemeral: true });
        try {
          const deletedCount = await purgeChannel(interaction.channel);
          await interaction.editReply(`✅ Cleared **${deletedCount}** message${deletedCount === 1 ? "" : "s"} in this channel.`);
        } catch (error) {
          console.error("/purge failed:", error);
          await interaction.editReply("❌ I couldn't clear this channel. Check that I have **Manage Messages**, **View Channel**, and **Read Message History** permissions.");
        }
        return;
      }

      // ==================================================
      // /DELETEROLES
      // ==================================================

      if (
        interaction.isChatInputCommand() &&
        interaction.commandName === "deleteroles"
      ) {
        if (!isOwner(interaction.member)) {
          await interaction.reply({
            content:
              "❌ Only the bot owner can use `/deleteroles`.",
            ephemeral: true,
          });
          return;
        }

        const confirmed =
          interaction.options.getBoolean("confirm");

        if (!confirmed) {
          await interaction.reply({
            content:
              "❌ Nothing was deleted. Use `/deleteroles confirm:true` when you are ready.",
            ephemeral: true,
          });
          return;
        }

        const guild = interaction.guild;

        const botMember =
          guild.members.me ||
          await guild.members.fetch(client.user.id);

        if (
          !botMember.permissions.has(
            PermissionFlagsBits.ManageRoles
          )
        ) {
          await interaction.reply({
            content:
              "❌ I need the **Manage Roles** permission to delete roles.",
            ephemeral: true,
          });
          return;
        }

        const botHighestRole =
          botMember.roles.highest;

        const rolesToDelete =
          guild.roles.cache
            .filter(
              role =>
                role.id !== guild.id &&
                !role.managed &&
                role.position < botHighestRole.position
            )
            .sort(
              (a, b) =>
                a.position - b.position
            );

        if (!rolesToDelete.size) {
          await interaction.reply({
            content:
              "ℹ️ There are no custom roles below my highest role that I can delete.",
            ephemeral: true,
          });
          return;
        }

        await interaction.deferReply({
          ephemeral: true,
        });

        let deletedCount = 0;
        let failedCount = 0;

        for (const role of rolesToDelete.values()) {
          try {
            await role.delete(
              `All roles deleted by ${interaction.user.tag}`
            );
            deletedCount++;
          } catch (error) {
            failedCount++;
            console.error(
              `Could not delete role "${role.name}" (${role.id}):`,
              error
            );
          }
        }

        await interaction.editReply(
          `🗑️ Deleted **${deletedCount}** role${
            deletedCount === 1 ? "" : "s"
          }.${
            failedCount
              ? ` Failed to delete **${failedCount}**.`
              : ""
          }`
        );

        return;
      }

      // ==================================================
      // /ADD
      // ==================================================

      if (
        interaction.isChatInputCommand() &&
        interaction.commandName ===
          "add"
      ) {

        // ----------------------------------------------
        // TICKET CHECK
        // ----------------------------------------------

        if (
          !isTicketChannel(
            interaction.channel
          )
        ) {

          await interaction.reply({
            content:
              "❌ This command can only be used inside a ticket.",

            ephemeral:
              true,
          });

          return;
        }

        // ----------------------------------------------
        // STAFF CHECK
        // ----------------------------------------------

        if (
          !isStaff(
            interaction.member
          )
        ) {

          await interaction.reply({
            content:
              "❌ Only the Staff Team can use this command.",

            ephemeral:
              true,
          });

          return;
        }

        const user =
          interaction.options.getUser(
            "user"
          );

        const role =
          interaction.options.getRole(
            "role"
          );

        // ----------------------------------------------
        // REQUIRE ONE
        // ----------------------------------------------

        if (
          !user &&
          !role
        ) {

          await interaction.reply({
            content:
              "❌ Please select a user or a role.",

            ephemeral:
              true,
          });

          return;
        }

        // ----------------------------------------------
        // DON'T ALLOW BOTH
        // ----------------------------------------------

        if (
          user &&
          role
        ) {

          await interaction.reply({
            content:
              "❌ Please select either a user or a role, not both.",

            ephemeral:
              true,
          });

          return;
        }

        // ----------------------------------------------
        // ADD USER
        // ----------------------------------------------

        if (
          user
        ) {

          const member =
            await interaction.guild.members
              .fetch(
                user.id
              )
              .catch(
                () => null
              );

          if (
            !member
          ) {

            await interaction.reply({
              content:
                "❌ That user is not in this server.",

              ephemeral:
                true,
            });

            return;
          }

          await interaction.channel.permissionOverwrites.edit(
            user.id,
            {
              ViewChannel:
                true,

              SendMessages:
                true,

              ReadMessageHistory:
                true,

              AttachFiles:
                true,
            }
          );

          await interaction.reply({
            content:
              `✅ ${user} has been added to this ticket.`,
          });

          return;
        }

        // ----------------------------------------------
        // ADD ROLE
        // ----------------------------------------------

        if (
          role
        ) {

          if (
            role.id ===
            interaction.guild.id
          ) {

            await interaction.reply({
              content:
                "❌ You can't add the @everyone role.",

              ephemeral:
                true,
            });

            return;
          }

          await interaction.channel.permissionOverwrites.edit(
            role.id,
            {
              ViewChannel:
                true,

              SendMessages:
                true,

              ReadMessageHistory:
                true,

              AttachFiles:
                true,
            }
          );

          await interaction.reply({
            content:
              `✅ ${role} has been added to this ticket.`,
          });

          return;
        }
      }

      // ==================================================
      // /REMOVE
      // ==================================================

      if (
        interaction.isChatInputCommand() &&
        interaction.commandName ===
          "remove"
      ) {

        // ----------------------------------------------
        // TICKET CHECK
        // ----------------------------------------------

        if (
          !isTicketChannel(
            interaction.channel
          )
        ) {

          await interaction.reply({
            content:
              "❌ This command can only be used inside a ticket.",

            ephemeral:
              true,
          });

          return;
        }

        // ----------------------------------------------
        // STAFF CHECK
        // ----------------------------------------------

        if (
          !isStaff(
            interaction.member
          )
        ) {

          await interaction.reply({
            content:
              "❌ Only the Staff Team can use this command.",

            ephemeral:
              true,
          });

          return;
        }

        const user =
          interaction.options.getUser(
            "user"
          );

        const role =
          interaction.options.getRole(
            "role"
          );

        // ----------------------------------------------
        // REQUIRE ONE
        // ----------------------------------------------

        if (
          !user &&
          !role
        ) {

          await interaction.reply({
            content:
              "❌ Please select a user or a role.",

            ephemeral:
              true,
          });

          return;
        }

        // ----------------------------------------------
        // DON'T ALLOW BOTH
        // ----------------------------------------------

        if (
          user &&
          role
        ) {

          await interaction.reply({
            content:
              "❌ Please select either a user or a role, not both.",

            ephemeral:
              true,
          });

          return;
        }

        // ----------------------------------------------
        // REMOVE USER
        // ----------------------------------------------

        if (
          user
        ) {

          if (
            user.id ===
            client.user.id
          ) {

            await interaction.reply({
              content:
                "❌ I can't remove myself from the ticket.",

              ephemeral:
                true,
            });

            return;
          }

          const ticketInfo =
            getTicketInfo(
              interaction.channel
            );

          // Don't remove ticket owner
          if (
            user.id ===
            ticketInfo.ownerId
          ) {

            await interaction.reply({
              content:
                "❌ You can't remove the ticket owner from their own ticket.",

              ephemeral:
                true,
            });

            return;
          }

          // Don't remove staff members
          const member =
            await interaction.guild.members
              .fetch(
                user.id
              )
              .catch(
                () => null
              );

          if (
            member &&
            isStaff(
              member
            )
          ) {

            await interaction.reply({
              content:
                "❌ You can't remove a Staff Team member from a ticket.",

              ephemeral:
                true,
            });

            return;
          }

          await interaction.channel.permissionOverwrites.delete(
            user.id
          );

          await interaction.reply({
            content:
              `✅ ${user} has been removed from this ticket.`,
          });

          return;
        }

        // ----------------------------------------------
        // REMOVE ROLE
        // ----------------------------------------------

        if (
          role
        ) {

          if (
            role.id ===
            interaction.guild.id
          ) {

            await interaction.reply({
              content:
                "❌ You can't remove the @everyone role.",

              ephemeral:
                true,
            });

            return;
          }

          // Don't remove staff role
          if (
            role.id ===
            (findStaffRole(interaction.guild)?.id || staffRoleId)
          ) {

            await interaction.reply({
              content:
                "❌ You can't remove the Staff Team role from a ticket.",

              ephemeral:
                true,
            });

            return;
          }

          await interaction.channel.permissionOverwrites.delete(
            role.id
          );

          await interaction.reply({
            content:
              `✅ ${role} has been removed from this ticket.`,
          });

          return;
        }
      }

      // ==================================================
      // TICKET DROPDOWN
      // ==================================================

      if (
        interaction.isStringSelectMenu() &&
        interaction.customId ===
          "ticket_category"
      ) {

        const guild =
          interaction.guild;

        if (!guild) {
          return;
        }

        const selected =
          ticketCategories.find(
            ticket =>
              ticket.value ===
              interaction.values[0]
          );

        if (!selected) {

          await interaction.reply({
            content:
              "❌ That ticket category is invalid.",

            ephemeral:
              true,
          });

          return;
        }

        // ==================================================
        // CHECK EXISTING TICKET
        // ==================================================

        const existingTicket =
          guild.channels.cache.find(
            channel =>
              channel.type ===
                ChannelType.GuildText &&

              isTicketChannel(channel) &&

              getTicketInfo(channel).ownerId ===
                interaction.user.id
          );

        if (
          existingTicket
        ) {

          await interaction.reply({
            content:
              `❌ You already have an open ticket: ${existingTicket}`,

            ephemeral:
              true,
          });

          return;
        }

        if (
          ticketsBeingCreated.has(
            interaction.user.id
          )
        ) {

          await interaction.reply({
            content:
              "⏳ Your ticket is already being created.",

            ephemeral:
              true,
          });

          return;
        }

        ticketsBeingCreated.add(
          interaction.user.id
        );

        try {

        // Answer right away: Discord only allows 3 seconds.
        await interaction.deferReply({
          ephemeral:
            true,
        });

        // ==================================================
        // STAFF ROLE
        // ==================================================

        const staffRole =
          findStaffRole(
            guild
          );

        // ==================================================
        // PERMISSIONS
        // ==================================================

        const permissionOverwrites = [

          {
            id:
              guild.roles.everyone.id,

            deny: [
              PermissionFlagsBits.ViewChannel,
            ],
          },

          {
            id:
              interaction.user.id,

            allow: [

              PermissionFlagsBits.ViewChannel,

              PermissionFlagsBits.SendMessages,

              PermissionFlagsBits.ReadMessageHistory,

              PermissionFlagsBits.AttachFiles,

            ],
          },
        ];

        // ==================================================
        // BOT PERMISSIONS
        // ==================================================

        const botMember =
          guild.members.me;

        if (
          botMember
        ) {

          permissionOverwrites.push({

            id:
              botMember.id,

            allow: [

              PermissionFlagsBits.ViewChannel,

              PermissionFlagsBits.SendMessages,

              PermissionFlagsBits.ReadMessageHistory,

              PermissionFlagsBits.ManageChannels,

              PermissionFlagsBits.AttachFiles,

              PermissionFlagsBits.ManageMessages,

            ],
          });
        }

        // ==================================================
        // STAFF PERMISSIONS
        // ==================================================

        if (
          staffRole
        ) {

          permissionOverwrites.push({

            id:
              staffRole.id,

            allow: [

              PermissionFlagsBits.ViewChannel,

              PermissionFlagsBits.SendMessages,

              PermissionFlagsBits.ReadMessageHistory,

              PermissionFlagsBits.AttachFiles,

            ],
          });
        }

        // ==================================================
        // RANDOM TICKET NUMBER
        // ==================================================

        let ticketNumber;

        let ticketName;

        do {

          ticketNumber =
            randomTicketNumber();

          ticketName =
            `ticket-${ticketNumber}`;

        } while (
          guild.channels.cache.some(
            channel =>
              channel.name ===
              ticketName
          )
        );

        // ==================================================
        // CREATE TICKET
        // ==================================================

        const ticketChannel =
          await guild.channels.create({

            name:
              ticketName,

            type:
              ChannelType.GuildText,

            parent:
              selected.categoryId,

            topic:
              `ticket-owner:${interaction.user.id}|ticket-type:${selected.label}`,

            permissionOverwrites,
          });

        // ==================================================
        // TICKET OPEN EMBED
        // ==================================================

        const ticketEmbed =
          new EmbedBuilder()

            .setColor(
              0xFF329B
            )

            .setDescription(

              "Please provide a detailed explanation of your issue along with any screenshots or video evidence.\n\n" +

              "If your issue is resolved before staff responds, you may close this ticket using the **Close** button below."
            )

            .setFooter({
              text:
                "The Slums Support • Ticket System",
            });

        // ==================================================
        // CLOSE BUTTON
        // ==================================================

        const closeButton =
          new ButtonBuilder()

            .setCustomId(
              "ticket_close"
            )

            .setLabel(
              "Close"
            )

            .setEmoji(
              "🔒"
            )

            .setStyle(
              ButtonStyle.Secondary
            );

        const closeRow =
          new ActionRowBuilder()
            .addComponents(
              closeButton
            );

        // ==================================================
        // SEND TICKET MESSAGE
        // ==================================================

        await ticketChannel.send({

          content:
            staffRole
              ? `${interaction.user} ${staffRole}`
              : `${interaction.user}`,

          embeds: [
            ticketEmbed,
          ],

          components: [
            closeRow,
          ],

        });

        // ==================================================
        // TICKET CREATED
        // ==================================================

        await interaction.editReply({

          content:
            `✅ Your ticket has been created: ${ticketChannel}`,

        });

        } finally {

          ticketsBeingCreated.delete(
            interaction.user.id
          );
        }

        return;
      }

      // ==================================================
      // CLOSE BUTTON
      // ==================================================

      if (
        interaction.isButton() &&
        interaction.customId ===
          "ticket_close"
      ) {

        if (
          !isTicketChannel(
            interaction.channel
          )
        ) {

          await interaction.reply({
            content:
              "❌ This is not a ticket channel.",

            ephemeral:
              true,
          });

          return;
        }

        const confirmButton =
          new ButtonBuilder()

            .setCustomId(
              "ticket_close_confirm"
            )

            .setLabel(
              "Yes"
            )

            .setStyle(
              ButtonStyle.Danger
            );

        const cancelButton =
          new ButtonBuilder()

            .setCustomId(
              "ticket_close_cancel"
            )

            .setLabel(
              "No"
            )

            .setStyle(
              ButtonStyle.Secondary
            );

        const row =
          new ActionRowBuilder()
            .addComponents(
              confirmButton,
              cancelButton
            );

        await interaction.reply({

          content:
            "🔒 Are you sure you want to close this ticket?",

          components: [
            row,
          ],

        });

        return;
      }

      // ==================================================
      // CLOSE YES
      // ==================================================

      if (
        interaction.isButton() &&
        interaction.customId ===
          "ticket_close_confirm"
      ) {

        if (
          !isTicketChannel(
            interaction.channel
          )
        ) {

          await interaction.reply({
            content:
              "❌ This is not a ticket channel.",

            ephemeral:
              true,
          });

          return;
        }

        // Answer right away: Discord only allows 3 seconds, and a long
        // transcript takes longer. This also stops double clicks.
        await interaction.update({

          content:
            "⏳ Saving transcript...",

          components: [],

        });

        const transcriptData =
          await createTranscript(
            interaction.channel,
            interaction.user.tag
          );

        await sendTranscript(
          interaction.guild,
          transcriptData
        );

        await sendTicketClosedDM(
          interaction.guild,
          transcriptData,
          isStaff(interaction.member)
            ? "Closed by staff using the ticket Close button"
            : "Closed by the user using the ticket Close button"
        );

        await interaction.editReply({

          content:
            "🔒 Transcript saved. This ticket will close in 3 seconds.",

          components: [],

        });

        setTimeout(
          async () => {

            await interaction.channel
              .delete(
                "Ticket closed using the Close button"
              )
              .catch(
                () => {}
              );

          },
          3000
        );

        return;
      }

      // ==================================================
      // CLOSE NO
      // ==================================================

      if (
        interaction.isButton() &&
        interaction.customId ===
          "ticket_close_cancel"
      ) {

        await interaction.update({

          content:
            "✅ Ticket close cancelled.",

          components: [],

        });

        return;
      }

    } catch (error) {

      console.error(
        "Interaction handling error:",
        error
      );

      if (
        interaction.replied ||
        interaction.deferred
      ) {

        await interaction
          .followUp({

            content:
              "❌ Something went wrong. Check the bot console for the error.",

            ephemeral:
              true,

          })

          .catch(
            () => {}
          );

      } else {

        await interaction
          .reply({

            content:
              "❌ Something went wrong. Check the bot console for the error.",

            ephemeral:
              true,

          })

          .catch(
            () => {}
          );
      }
    }
  }
);

// ==================================================
// LOGIN
// ==================================================

// Without these, one connection error can crash the whole bot.
client.on(
  Events.Error,
  error =>
    console.error(
      "Discord client error:",
      error
    )
);

process.on(
  "unhandledRejection",
  error =>
    console.error(
      "Unhandled error:",
      error
    )
);

client.login(
  token
).catch(
  error => {

    console.error(
      "Login failed. Check DISCORD_TOKEN, and that Presence Intent, " +
        "Server Members Intent and Message Content Intent are on in the Discord Developer Portal:",
      error
    );

    process.exit(1);
  }
);
