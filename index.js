const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  REST,
  Routes,
} = require("discord.js");

const TOKEN = "MTU4MDI5MTg3OTUyNDkwMDk5Ng.GTBfkt.sf2HJxc83ePUpm7LMW1V_dYunXaWMr56hPnYyE";
const CLIENT_ID = "1580291879524900996";
const GUILD_ID = "1493971997850603601";
const LICENSE_CHANNEL_ID = "1580290298905624686";
const ADMIN_ROLE_ID = "1580290556356206592";
const OWNER_ROLE_ID = "1580290556356206592";
const DB_PATH = path.join(__dirname, "licenses.json");

function loadDb() {
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify({ licenses: [] }, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
}

function saveDb(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

function generateCode16() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.randomBytes(16);
  let out = "";
  for (let i = 0; i < 16; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

const commands = [
  new SlashCommandBuilder()
    .setName("wygenerujlicencje")
    .setDescription("Generuje 16-znakowy kod licencji dla użytkownika i produktu")
    .addStringOption((opt) =>
      opt
        .setName("nick")
        .setDescription("Nick użytkownika, dla którego generujesz licencję")
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName("produkt")
        .setDescription("Nazwa tego, co kupił (lub dowolny wpis)")
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("sprawdzlicencje")
    .setDescription("Pokazuje prywatnie produkty przypisane do podanego nicku (bez kodu)")
    .addStringOption((opt) =>
      opt
        .setName("nick")
        .setDescription("Nick gracza, którego produkty chcesz sprawdzić")
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("usunlicencje")
    .setDescription("Usuwa licencję po nicku oraz kodzie i usuwa wiadomość z kanału")
    .addStringOption((opt) =>
      opt
        .setName("nick")
        .setDescription("Nick użytkownika przypisany do licencji")
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName("kod")
        .setDescription("16-znakowy kod licencji do usunięcia")
        .setRequired(true)
    ),
].map((c) => c.toJSON());

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once("ready", async () => {
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  try {
    if (GUILD_ID && !GUILD_ID.startsWith("WKLEJ_")) {
      await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), {
        body: commands,
      });
    } else {
      await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    }
    console.log(`Zalogowano jako ${client.user.tag} i zarejestrowano komendy.`);
  } catch (err) {
    console.error("Błąd rejestracji komend:", err);
  }
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "wygenerujlicencje") {
    const member = interaction.member;
    const hasAdminRole = member?.roles?.cache?.has(ADMIN_ROLE_ID);

    if (!hasAdminRole) {
      return interaction.reply({
        content: "Nie masz wymaganej roli, aby wygenerować licencję.",
        ephemeral: true,
      });
    }

    const nick = interaction.options.getString("nick", true).trim();
    const produkt = interaction.options.getString("produkt", true).trim();
    const db = loadDb();

    let code = generateCode16();
    while (db.licenses.some((item) => item.code === code)) {
      code = generateCode16();
    }

    let channelMessageId = null;

    if (LICENSE_CHANNEL_ID && !LICENSE_CHANNEL_ID.startsWith("WKLEJ_")) {
      const channel = await client.channels.fetch(LICENSE_CHANNEL_ID).catch(() => null);
      if (channel && channel.isTextBased()) {
        const sentMsg = await channel.send(
          `Nowa licencja dla **${nick}** | Produkt: **${produkt}** | Kod: \`${code}\` (wygenerował: ${interaction.user})`
        );
        channelMessageId = sentMsg.id;
      }
    }

    const record = {
      code,
      nick,
      produkt,
      channelMessageId,
      createdBy: interaction.user.tag,
      createdAt: new Date().toISOString(),
    };

    db.licenses.push(record);
    saveDb(db);

    return interaction.reply({
      content: `Wygenerowano licencję dla **${nick}** (**${produkt}**): \`${code}\``,
      ephemeral: true,
    });
  }

  if (interaction.commandName === "sprawdzlicencje") {
    const nickQuery = interaction.options.getString("nick", true).trim();
    const db = loadDb();

    const matches = db.licenses.filter(
      (item) => item.nick.toLowerCase() === nickQuery.toLowerCase()
    );

    if (matches.length === 0) {
      return interaction.reply({
        content: `Nie znaleziono żadnych produktów przypisanych do gracza **${nickQuery}**.`,
        ephemeral: true,
      });
    }

    const productsList = matches
      .map((item) => `• **${item.produkt || "brak nazwy produktu"}**`)
      .join("\n");

    return interaction.reply({
      content: `Produkty przypisane do gracza **${matches[0].nick}**:\n${productsList}`,
      ephemeral: true,
    });
  }

  if (interaction.commandName === "usunlicencje") {
    const member = interaction.member;
    const hasOwnerRole = member?.roles?.cache?.has(OWNER_ROLE_ID);

    if (!hasOwnerRole) {
      return interaction.reply({
        content: "Tylko osoba z rolą właściciel może usuwać licencje.",
        ephemeral: true,
      });
    }

    const nickQuery = interaction.options.getString("nick", true).trim();
    const codeQuery = interaction.options.getString("kod", true).trim();
    const db = loadDb();

    const index = db.licenses.findIndex(
      (item) =>
        item.nick.toLowerCase() === nickQuery.toLowerCase() &&
        item.code === codeQuery
    );

    if (index === -1) {
      return interaction.reply({
        content: `Nie znaleziono licencji o kodzie \`${codeQuery}\` przypisanej do **${nickQuery}**.`,
        ephemeral: true,
      });
    }

    const [removed] = db.licenses.splice(index, 1);
    saveDb(db);

    let messageDeleted = false;
    if (LICENSE_CHANNEL_ID && !LICENSE_CHANNEL_ID.startsWith("WKLEJ_")) {
      const channel = await client.channels.fetch(LICENSE_CHANNEL_ID).catch(() => null);
      if (channel && channel.isTextBased()) {
        let targetMsg = null;

        if (removed.channelMessageId) {
          targetMsg = await channel.messages.fetch(removed.channelMessageId).catch(() => null);
        }

        if (!targetMsg) {
          const recentMessages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
          if (recentMessages) {
            targetMsg = recentMessages.find((m) => m.content.includes(removed.code)) || null;
          }
        }

        if (targetMsg) {
          await targetMsg
            .delete()
            .then(() => {
              messageDeleted = true;
            })
            .catch(() => {});
        }
      }
    }

    return interaction.reply({
      content: `Usunięto licencję \`${removed.code}\` dla gracza **${removed.nick}** (**${removed.produkt || "brak nazwy"}**)${
        messageDeleted
          ? " oraz usunięto wiadomość z kanału."
          : " (nie udało się usunąć wiadomości z kanału — sprawdź uprawnienia bota na kanale)."
      }`,
      ephemeral: true,
    });
  }
});

client.login(TOKEN);