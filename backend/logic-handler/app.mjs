import gremlin from "gremlin";

const DriverRemoteConnection = gremlin.driver.DriverRemoteConnection;
const traversal = gremlin.process.AnonymousTraversalSource.traversal;
const __ = gremlin.process.statics;

export const lambdaHandler = async (event) => {
  console.log("Logic Handler:", JSON.stringify(event));

  let useCase = "General";
  let action = "query";

  // Parse Event Body
  if (event.body) {
    try {
      const b = JSON.parse(event.body);
      useCase = b.useCase || useCase;
      action = b.action || action;
    } catch (e) {}
  } else if (event.action) {
    action = event.action;
  } else if (event.useCase) {
    useCase = event.useCase;
  }

  const url = `wss://${process.env.NEPTUNE_ENDPOINT}:${process.env.NEPTUNE_PORT}/gremlin`;
  const dc = new DriverRemoteConnection(url, {});
  const g = traversal().withRemote(dc);

  try {
    // --- SEEDING LOGIC (The Important Part) ---
    // --- SEEDING LOGIC ---
    if (action === "seed") {
      console.log("🌱 NUKING and Re-Seeding Database...");

      // 1. Drop EVERYTHING (Force clean slate)
      await g.V().drop().iterate();

      // 2. Add 'Inspection'
      const v1 = await g.addV("UseCase").property("name", "Checksheet").next();
      const p1 = await g
        .addV("Prompt")
        // VERY SPECIFIC PROMPT FOR EXCEL
        .property(
          "text",
          'Extract a maintenance checklist table. Columns must be: Item, Action, Frequency. Look for "Maintenance" or "Check" sections. Do not summarize.',
        )
        .property("format", "xlsx")
        .next();
      await g.V(v1.value).addE("hasPrompt").to(p1.value).next();

      // 3. Add 'WorkInstructions'
      const v2 = await g
        .addV("UseCase")
        .property("name", "WorkInstructions")
        .next();
      const p2 = await g
        .addV("Prompt")
        // VERY SPECIFIC PROMPT FOR WORD
        .property(
          "text",
          'Create detailed step-by-step work instructions for "Manual Operation". JSON format: [{"Section": "Title", "Content": "Step details..."}].',
        )
        .property("format", "docx")
        .next();
      await g.V(v2.value).addE("hasPrompt").to(p2.value).next();

      return {
        statusCode: 200,
        body: JSON.stringify({ message: "Database Reset & Seeded" }),
      };
    }

    // --- QUERY LOGIC ---
    const result = await g
      .V()
      .has("UseCase", "name", useCase)
      .out("hasPrompt")
      .project("text", "format")
      .by(__.values("text"))
      .by(__.values("format").fold().coalesce(__.unfold(), __.constant("xlsx")))
      .next();

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        useCase,
        prompt: result.value?.text || "Summarize",
        format: result.value?.format || "xlsx",
      }),
    };
  } catch (e) {
    console.error(e);
    return { statusCode: 500, body: e.message };
  } finally {
    await dc.close();
  }
};
