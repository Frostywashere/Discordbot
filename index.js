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

const vanityText = ".gg/theslumsrp";
const vanityRewardRoleId = "1559019938860245113";
const vanityAnnouncementChannelId = "1586554204099580046";

// Only Discord custom statuses are exposed through the Presence API.
// Discord profile About Me/bio is not available through this API.
function hasVanityCustomStatus(presence) {
  return Boolean(presence?.activities?.some(activity =>
    activity.type === 4 &&
    typeof activity.state === "string" &&
    activity.state.toLowerCase().includes(vanityText)
  ));
}

// The card posted when someone gains or loses the vanity role.
function createVanityEmbed(member, title, description) {
  return new EmbedBuilder()
    .setColor(0xFF0A8A)
    .setAuthor({
      name: member.user.username,
      iconURL: member.user.displayAvatarURL({ extension: "png", size: 64 }),
    })
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: `ID: ${member.id}` })
    .setTimestamp();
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
      await member.roles.add(role, `Added ${vanityText} to Discord custom status`);
      vanityLastState.set(key, true);
      const channel = await guild.channels.fetch(vanityAnnouncementChannelId).catch(() => null);
      if (channel?.isTextBased() && typeof channel.send === "function") {
        const announcement = createVanityEmbed(
          member,
          "Vanity Role Added",
          `${member} added the vanity (${vanityText}) to their status, so their role has been added.`
        );
        await channel.send({ embeds: [announcement], allowedMentions: { parse: [] } })
          .catch(error => console.error("Vanity announcement failed:", error));
      } else {
        console.warn(`Vanity announcement channel ${vanityAnnouncementChannelId} unavailable`);
      }
      console.log(`Granted vanity reward to ${member.user.tag}`);
    } else if (!qualifies && hasRole) {
      await member.roles.remove(role, `Removed ${vanityText} from Discord custom status`);
      vanityLastState.set(key, false);
      const channel = await guild.channels.fetch(vanityAnnouncementChannelId).catch(() => null);
      if (channel?.isTextBased() && typeof channel.send === "function") {
        const announcement = createVanityEmbed(
          member,
          "Vanity Role Removed",
          `${member} removed the vanity from their status, so their role has been removed.`
        );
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
const stickyTitle = [
  "## 🌴 The Slums Whitelist",
  "**Free whitelist will not always be an option**, so get yours while you still can!",
  "Tell your friends, bring your whole crew, and get everybody whitelisted before it ends. We can't wait to see you in the city! 💗",
].join("\n");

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
    `> <#${ticketsChannelId}> Request **Female Verification**`,
    `> <#${reactionRolesChannelId}> Pick up your **Reaction Roles**`,
  ],
];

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
    const options = {
      allowedMentions: { parse: [] },
      flags: [MessageFlags.IsComponentsV2, MessageFlags.SuppressNotifications],
    };
    try {
      stickyMessage = await channel.send({
        ...options,
        components: [createStickyContainer("attachment://logo.webp")],
        files: [
          new AttachmentBuilder(Buffer.from(logoData, "base64"), { name: "logo.webp" }),
        ],
      });
    } catch (error) {
      console.error("Could not attach the WL logo, using the banner. The bot needs Attach Files in the WL channel:", error);
      stickyMessage = await channel.send({
        ...options,
        components: [createStickyContainer(bannerImage)],
      });
    }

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
// LOGO PICTURE (this is the logo itself, don't edit it)
// ==================================================

const logoData = [
  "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",
].join("");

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
