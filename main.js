// San Diego Temperature vs The World (D3 v7)
// Data: data/cities.json, produced by pipeline/fetch_cmip6.py

const SD = "San Diego";
const GLOBAL = "Global average";
const tip = d3.select("#tooltip");
const fmt1 = (v) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(1) + " °C";
const fmt2 = (v) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2) + " °C";

const state = { scen: "ssp245", year: 2100, city: null, revealed: false };

Promise.all([d3.json("data/cities.json"), d3.json("data/countries-110m.json")])
  .then(([data, world]) => init(data, world))
  .catch((err) => {
    console.error(err);
    d3.select("#map").append("p").attr("class", "todo")
      .text("Data file not found. Run pipeline/fetch_cmip6.py to create data/cities.json.");
  });

function init(data, world) {
  const models = data.models;
  const years = data.years_hist.concat(data.years_ssp);
  const y0 = years[0];
  const yi = (y) => y - y0;

  // ---------- prepare series: full 1850-2100 per city, scenario, model
  data.cities.forEach((c) => {
    c.full = {};
    for (const s of ["ssp245", "ssp585"]) {
      c.full[s] = models.map((m) => c.historical[m].concat(c[s][m]).map((v) => (v == null ? NaN : v)));
    }
  });
  const byName = new Map(data.cities.map((c) => [c.name, c]));
  const sd = byName.get(SD);
  const realCities = data.cities.filter((c) => c.lat != null);

  // 20-year trailing mean ending in `year`, averaged over models
  function warming(c, scen, year) {
    const end = yi(year), start = Math.max(0, end - 19);
    const perModel = c.full[scen].map((arr) => d3.mean(arr.slice(start, end + 1)));
    return d3.mean(perModel);
  }
  function warmingRange(c, scen, year) {
    const end = yi(year), start = Math.max(0, end - 19);
    return d3.extent(c.full[scen].map((arr) => d3.mean(arr.slice(start, end + 1))));
  }

  // ---------- hook sentence (computed from the data)
  function updateHook() {
    const ranked = realCities.map((c) => ({ c, v: warming(c, state.scen, 2100) })).sort((a, b) => a.v - b.v);
    const rank = ranked.findIndex((d) => d.c === sd) + 1;
    const glob = byName.get(GLOBAL);
    const g = glob ? warming(glob, state.scen, 2100) : null;
    const sdv = warming(sd, state.scen, 2100);
    d3.select("#hook").html(
      `Climate change is warming every city on Earth, but not equally. Out of ${ranked.length} major cities, ` +
      `<strong>San Diego ranks #${rank} for the least warming</strong> by 2100 (${fmt1(sdv)}` +
      (g != null ? `, versus ${fmt1(g)} for the planet as a whole` : "") +
      `). How does your city compare?`);
  }

  // ================= MAP =================
  const MW = 860, MH = 440;
  const projection = d3.geoNaturalEarth1().fitExtent([[4, 4], [MW - 4, MH - 4]], { type: "Sphere" });
  const path = d3.geoPath(projection);
  const mapSvg = d3.select("#map").append("svg").attr("viewBox", [0, 0, MW, MH])
    .attr("role", "img").attr("aria-label", "World map of projected warming by city");
  mapSvg.append("path").datum({ type: "Sphere" }).attr("class", "sphere").attr("d", path);
  mapSvg.append("g").selectAll("path")
    .data(topojson.feature(world, world.objects.countries).features)
    .join("path").attr("class", "land").attr("d", path);

  const allW = [];
  for (const c of realCities) for (const s of ["ssp245", "ssp585"]) allW.push(warming(c, s, 2100));
  const maxW = Math.ceil(Math.max(2, d3.max(allW)));
  // start the ramp at a visible orange so cool years aren't white-on-white
  const color = d3.scaleSequential((t) => d3.interpolateOrRd(0.18 + 0.82 * t)).domain([0, maxW]).clamp(true);
  // size repeats the warming so changes over time are easy to see
  const radius = d3.scaleSqrt().domain([0, maxW]).range([3, 17]).clamp(true);

  const yearLabel = mapSvg.append("text").attr("class", "map-year").attr("x", 24).attr("y", MH - 40);
  const sourceLabel = mapSvg.append("text").attr("class", "map-source").attr("x", 26).attr("y", MH - 20);
  const annoMapG = mapSvg.append("g").attr("class", "map-anno");   // raised above dots later
  const dotsG = mapSvg.append("g");
  const labelsG = mapSvg.append("g");
  const dots = dotsG.selectAll("circle").data(realCities, (d) => d.name).join("circle")
    .attr("class", (d) => "city-dot" + (d.name === SD ? " sd" : ""))
    .attr("cx", (d) => projection([d.lon, d.lat])[0])
    .attr("cy", (d) => projection([d.lon, d.lat])[1])
    .on("pointermove", (event, d) => {
      const v = warming(d, state.scen, state.year), r = warmingRange(d, state.scen, state.year);
      const diff = v - warming(sd, state.scen, state.year);
      showTip(event, `<b>${d.name}</b> <span class="muted">${d.country}</span><br>
        Warming (${state.year - 19}–${state.year}): <b>${fmt1(v)}</b><br>
        <span class="muted">Model range: ${fmt1(r[0])} to ${fmt1(r[1])}</span>` +
        (d.name !== SD ? `<br>vs San Diego: <b>${fmt1(diff)}</b><br><span class="muted">Click to compare</span>` : ""));
    })
    .on("pointerleave", hideTip)
    .on("click", (_, d) => { if (d.name !== SD) selectCity(d.name, true); });

  const labels = labelsG.selectAll("text").data(realCities, (d) => d.name).join("text")
    .attr("class", (d) => "city-label" + (d.name === SD ? " sd" : ""))
    .attr("x", (d) => projection([d.lon, d.lat])[0] + 10)
    .attr("y", (d) => projection([d.lon, d.lat])[1] + 4)
    .text((d) => d.name);

  // legend
  const legendSvg = d3.select("#legend").append("svg").attr("viewBox", [0, 0, 380, 52]);
  (function drawLegend() {
    const x = d3.scaleLinear().domain(color.domain()).range([16, 360]);
    const grad = legendSvg.append("defs").append("linearGradient").attr("id", "lg");
    d3.range(0, 1.01, 0.1).forEach((t) => grad.append("stop").attr("offset", t).attr("stop-color", color(x.invert(16 + t * 344))));
    legendSvg.append("rect").attr("x", 16).attr("y", 4).attr("width", 344).attr("height", 10).attr("rx", 2).attr("fill", "url(#lg)");
    legendSvg.append("g").attr("class", "axis").attr("transform", "translate(0,15)")
      .call(d3.axisBottom(x).ticks(5).tickSize(3).tickFormat((v) => "+" + v + "°C"))
      .call((g) => g.select(".domain").remove());
    legendSvg.append("text").attr("class", "lbl").attr("x", 16).attr("y", 48).text("Darker and bigger dots = more warming");
  })();

  // ================= RANKING =================
  const RW = 260, rowH = 15, rm = { t: 18, l: 92, r: 46 };
  const rankData = () => data.cities.map((c) => ({ c, v: warming(c, state.scen, state.year) })).sort((a, b) => b.v - a.v);
  const RH = rm.t + data.cities.length * rowH + 4;
  const rankSvg = d3.select("#rank").append("svg").attr("viewBox", [0, 0, RW, RH]);
  const rx = d3.scaleLinear().range([rm.l, RW - rm.r]);
  const rankAxis = rankSvg.append("g").attr("class", "axis").attr("transform", `translate(0,${rm.t - 4})`);
  const rankG = rankSvg.append("g");

  function drawRank() {
    const d = rankData();
    rx.domain([Math.min(0, d3.min(d, (e) => e.v)), Math.max(1, d3.max(d, (e) => e.v))]).nice();
    rankAxis.call(d3.axisTop(rx).ticks(3).tickSize(3).tickFormat((v) => "+" + v + "°")).call((g) => g.select(".domain").remove());
    const rows = rankG.selectAll("g.rank-row").data(d, (e) => e.c.name).join((enter) => {
      const g = enter.append("g").attr("class", "rank-row");
      g.append("rect").attr("class", "rank-bg").attr("x", 0).attr("width", RW).attr("height", rowH).attr("y", -rowH / 2);
      g.append("text").attr("class", "rank-name").attr("x", rm.l - 6).attr("dy", "0.35em").attr("text-anchor", "end");
      g.append("rect").attr("class", "rank-bar").attr("height", rowH - 5).attr("y", -(rowH - 5) / 2).attr("rx", 2);
      g.append("text").attr("class", "lbl rank-val").attr("dy", "0.35em");
      return g;
    });
    rows.attr("class", (e) => "rank-row" + (e.c.name === SD ? " sd" : "") + (e.c.name === state.city ? " sel" : "") + (e.c.name === GLOBAL ? " global" : ""))
      .on("click", (_, e) => { if (e.c.name !== SD && e.c.name !== GLOBAL) selectCity(e.c.name, true); })
      .on("pointermove", (event, e) => showTip(event, `<b>${e.c.name}</b><br>Warming: <b>${fmt2(e.v)}</b>`))
      .on("pointerleave", hideTip)
      .transition().duration(350).attr("transform", (e, i) => `translate(0,${rm.t + i * rowH + rowH / 2})`);
    rows.select(".rank-name").text((e) => e.c.name);
    rows.select(".rank-bar").transition().duration(350)
      .attr("x", rx(0)).attr("width", (e) => Math.max(1, rx(e.v) - rx(0)))
      .attr("fill", (e) => (e.c.name === SD ? "var(--sd)" : e.c.name === state.city ? "var(--city)" : e.c.name === GLOBAL ? "var(--ink-3)" : color(e.v)));
    rows.select(".rank-val").transition().duration(350).attr("x", (e) => rx(e.v) + 4).text((e) => fmt1(e.v));
  }

  function updateMap() {
    dots.sort((a, b) => warming(b, state.scen, state.year) - warming(a, state.scen, state.year))  // small dots on top
      .transition().duration(250)
      .attr("fill", (d) => color(warming(d, state.scen, state.year)))
      .attr("r", (d) => radius(warming(d, state.scen, state.year)));
    labels.attr("text-anchor", (d) => (d.name === SD ? "end" : "start"))
      .transition().duration(250)
      .attr("x", (d) => projection([d.lon, d.lat])[0] + (d.name === SD ? -1 : 1) * (radius(warming(d, state.scen, state.year)) + 4));
    yearLabel.text(state.year);
    drawMapAnnotations();
    const scenName = state.scen === "ssp245" ? "current-path scenario (SSP2-4.5)" : "worst-case scenario (SSP5-8.5)";
    sourceLabel.classed("future", state.year > 2026)
      .text(state.year > 2026
        ? `PROJECTION · average of 5 CMIP6 climate models · ${scenName}`
        : "Simulated by 5 CMIP6 climate models (historical runs)");
    dots.classed("sel", (d) => d.name === state.city);
    labels.classed("sel", (d) => d.name === state.city)
      .style("display", (d) => (d.name === SD || d.name === state.city ? null : "none"));
    d3.select("#map-title").text(`How much warmer each city gets by ${state.year}`);
    d3.select("#year-out").text(state.year);
    drawRank();
  }

  // ================= MAP ANNOTATIONS =================
  function drawMapAnnotations() {
    annoMapG.raise().selectAll("*").remove();
    if (state.year < 1990) return;            // warming is too small to talk about before then
    const la = byName.get("Los Angeles");
    const sdv = warming(sd, state.scen, state.year), lav = la ? warming(la, state.scen, state.year) : null;
    // San Diego vs Los Angeles callout, placed out in the Pacific
    const [sx, sy] = projection([sd.lon, sd.lat]);
    const [tx, ty] = projection([-160, 14]);
    annoMapG.append("path").attr("class", "anno-line")
      .attr("d", `M${sx - radius(sdv) - 2},${sy + 2} Q${sx - 40},${ty - 10} ${tx + 118},${ty - 18}`);
    const t = annoMapG.append("text").attr("class", "anno-text").attr("x", tx).attr("y", ty);
    t.append("tspan").attr("x", tx).attr("dy", 0).attr("class", "anno-strong").text(`San Diego ${fmt1(sdv)}`);
    if (lav != null) t.append("tspan").attr("x", tx).attr("dy", 15).text(`Los Angeles ${fmt1(lav)}, just 120 miles north`);
    // fastest-warming city callout
    const top = realCities.map((c) => ({ c, v: warming(c, state.scen, state.year) })).sort((a, b) => b.v - a.v)[0];
    if (top && top.c !== sd) {
      const [cx, cy] = projection([top.c.lon, top.c.lat]);
      const up = cy - radius(top.v) - 30;
      annoMapG.append("line").attr("class", "anno-line").attr("x1", cx).attr("x2", cx).attr("y1", cy - radius(top.v) - 2).attr("y2", up + 4);
      annoMapG.append("text").attr("class", "anno-text anno-strong").attr("x", cx).attr("y", up).attr("text-anchor", "middle")
        .text(`Fastest: ${top.c.name} ${fmt1(top.v)}`);
    }
  }

  // ================= STORY FACTS (filled from the data, so the text always matches it) =================
  // same smoothing as the line chart (10-year, 5-model average), so the numbers match
  function crossYear(c, scen, level) {
    const hit = smoothSeries(c, scen).find((d) => d.y >= 1950 && d.mean >= level);
    return hit ? hit.y : null;
  }
  function fillFacts() {
    const glob = byName.get(GLOBAL);
    const ranked = realCities.map((c) => ({ c, v: warming(c, "ssp245", 2100) })).sort((a, b) => a.v - b.v);
    const names = (arr) => arr.map((d) => d.c.name).join(", ").replace(/, ([^,]*)$/, " and $1");
    const sd245 = warming(sd, "ssp245", 2100), sd585 = warming(sd, "ssp585", 2100);
    const gap = (n) => { const c = byName.get(n); return c ? warming(c, "ssp245", 2100) - sd245 : null; };
    const sdC = crossYear(sd, "ssp245", 1.5), gC = glob ? crossYear(glob, "ssp245", 1.5) : null;
    const facts = {
      globalNow: glob ? `${warming(glob, "ssp245", 2025).toFixed(1)} °C` : "1 °C",
      coolest: names(ranked.slice(0, ranked.findIndex((d) => d.c === sd) + 1)),
      hottest: names(ranked.slice(-3).reverse()),
      laGap: gap("Los Angeles") != null ? `${gap("Los Angeles").toFixed(1)} °C` : "",
      phxGap: gap("Phoenix") != null ? `${gap("Phoenix").toFixed(1)} °C` : "",
      sdCross: sdC ?? "after 2100",
      sdDelay: sdC && gC ? `${sdC - gC} years` : "a few years",
      sd245: fmt1(sd245), sd585: fmt1(sd585),
    };
    d3.selectAll("[data-fact]").each(function () {
      const k = this.dataset.fact;
      if (facts[k] != null && facts[k] !== "") this.textContent = facts[k];
    });
    // the takeaway stays on the current path (SSP2-4.5), the closest match to today's policies
    const hottest = ranked[ranked.length - 1];
    // city with the biggest gap between current path and worst case by 2100
    const widest = realCities
      .map((c) => ({ c, v: warming(c, "ssp585", 2100) - warming(c, "ssp245", 2100) }))
      .sort((a, b) => b.v - a.v)[0];
    const deg = (v) => `${v.toFixed(1)} °C`;
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    const yrs = (n) => `${words[n] ?? n} year${n === 1 ? "" : "s"}`;
    const vsWorld = glob ? `the global average (${deg(warming(glob, "ssp245", 2100))}) and ` : "";
    const timing = sdC && gC
      ? `, yet it passes the Paris Climate Agreement's 1.5 °C limit <strong>only ${yrs(sdC - gC)} after the world</strong>`
      : "";
    d3.select("#takeaway-text").html(
      `The ocean slows San Diego's warming but can't stop it. ` +
      `On our current path, San Diego warms ${deg(sd245)} by 2100, less than ${vsWorld}${hottest.c.name} (${deg(hottest.v)})${timing}. ` +
      `Inland cities have even more at stake: the gap between the current path and the worst case is ` +
      `${deg(sd585 - sd245)} here but ${deg(widest.v)} in ${widest.c.name}. ` +
      `Which future we get depends on the whole world, so waiting for it to reach your city is no plan. ` +
      `<strong>We have to act now.</strong>`
    );
  }

  // ================= TAKEAWAY: DUMBBELL CHART =================
  function drawDumbbell() {
    const rows = ["San Diego", "Los Angeles", "Phoenix", GLOBAL]
      .concat([realCities.map((c) => ({ c, v: warming(c, "ssp245", 2100) })).sort((a, b) => b.v - a.v)[0].c.name])
      .filter((n, i, a) => byName.has(n) && a.indexOf(n) === i)
      .map((n) => ({ n, a: warming(byName.get(n), "ssp245", 2100), b: warming(byName.get(n), "ssp585", 2100) }));
    const W = 760, rh = 34, m = { t: 30, r: 70, b: 26, l: 120 };
    const H = m.t + rows.length * rh + m.b;
    const svg = d3.select("#dumbbell").append("svg").attr("viewBox", [0, 0, W, H]).attr("role", "img")
      .attr("aria-label", "Warming by 2100 under two emissions paths");
    const x = d3.scaleLinear().domain([0, Math.ceil(d3.max(rows, (d) => d.b))]).range([m.l, W - m.r]);
    const y = d3.scaleBand().domain(rows.map((d) => d.n)).range([m.t, H - m.b]).padding(0.4);
    svg.append("g").attr("class", "axis grid").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(6).tickSize(-(H - m.t - m.b)).tickFormat((v) => "+" + v + "°C"))
      .call((g) => g.select(".domain").remove());
    // reference line: the Paris Agreement's 1.5 °C limit, drawn under the rows
    svg.append("line").attr("class", "ref-line").attr("x1", x(1.5)).attr("x2", x(1.5)).attr("y1", m.t - 4).attr("y2", H - m.b);
    svg.append("text").attr("class", "lbl").attr("x", x(1.5) + 6).attr("y", H - m.b - 6).text("Paris limit (1.5 °C)");
    const g = svg.append("g").selectAll("g").data(rows).join("g").attr("transform", (d) => `translate(0,${y(d.n) + y.bandwidth() / 2})`);
    g.append("text").attr("class", (d) => "db-name" + (d.n === SD ? " sd" : "")).attr("x", m.l - 10).attr("dy", "0.35em").attr("text-anchor", "end").text((d) => d.n);
    // dots are colored by how hot they get, in 1 °C steps
    const bins = [3, 4, 5, 6];
    const heat = (v) => `var(--h${d3.bisectRight(bins, v)})`;
    const defs = svg.append("defs");
    rows.forEach((d, i) => {
      const gr = defs.append("linearGradient").attr("id", `db-grad-${i}`).attr("gradientUnits", "userSpaceOnUse")
        .attr("x1", x(d.a)).attr("x2", x(d.b)).attr("y1", 0).attr("y2", 0);
      gr.append("stop").attr("offset", "0%").style("stop-color", heat(d.a)).style("stop-opacity", 0.6);
      gr.append("stop").attr("offset", "100%").style("stop-color", heat(d.b)).style("stop-opacity", 0.9);
    });
    g.append("line").attr("class", "db-link").attr("x1", (d) => x(d.a)).attr("x2", (d) => x(d.b) - 10).attr("stroke", (d, i) => `url(#db-grad-${i})`);
    // fill shows the scenario: filled dot = current path, hollow ring = worst case
    g.append("circle").attr("class", "db-a").attr("r", 7).attr("cx", (d) => x(d.a)).style("fill", (d) => heat(d.a));
    g.append("circle").attr("class", "db-b").attr("r", 8).attr("cx", (d) => x(d.b)).style("stroke", (d) => heat(d.b));
    g.append("text").attr("class", "lbl db-val").attr("x", (d) => x(d.b) + 14).attr("dy", "0.35em").style("fill", (d) => heat(d.b))
      .text((d) => `${fmt1(d.b)} (+${(d.b - d.a).toFixed(1)})`);
    // key: filled vs hollow = scenario, color = warming step
    const key = svg.append("g").attr("transform", `translate(${m.l},12)`);
    key.append("circle").attr("class", "db-key-a").attr("r", 6).attr("cx", 6);
    key.append("text").attr("class", "lbl").attr("x", 16).attr("dy", "0.35em").text("Current path (SSP2-4.5)");
    key.append("circle").attr("class", "db-key-b").attr("r", 6).attr("cx", 176);
    key.append("text").attr("class", "lbl").attr("x", 190).attr("dy", "0.35em").text("Worst case (SSP5-8.5)");
    const steps = ["<3°", "3–4°", "4–5°", "5–6°", "6°+"];
    const sk = key.append("g").attr("transform", "translate(340,0)");
    steps.forEach((t, i) => {
      sk.append("rect").attr("x", i * 54).attr("y", -6).attr("width", 12).attr("height", 12).attr("rx", 3).style("fill", `var(--h${i})`);
      sk.append("text").attr("class", "lbl").attr("x", i * 54 + 16).attr("dy", "0.35em").text(t);
    });
  }

  // ================= GUESS + LINE CHART =================
  const select = d3.select("#city-select");
  select.selectAll("option").data([{ name: "" }].concat(realCities.filter((c) => c.name !== SD).sort((a, b) => d3.ascending(a.name, b.name))))
    .join("option").attr("value", (d) => d.name).text((d) => (d.name ? `${d.name}, ${d.country}` : "Choose a city…"));
  select.on("change", function () { selectCity(this.value || null, false); });
  const guessInput = d3.select("#guess-input");
  guessInput.on("input", function () {
    d3.select("#guess-out").text(`${fmt1(+this.value)} vs San Diego`);
  });
  d3.select("#reveal").on("click", () => { if (state.city) { state.revealed = true; drawLines(); } });

  const LW = 1100, LH = 340, lm = { t: 20, r: 120, b: 28, l: 48 };
  const lx = d3.scaleLinear().domain([1900, 2100]).range([lm.l, LW - lm.r]);
  const ly = d3.scaleLinear().range([LH - lm.b, lm.t]);
  const lineSvg = d3.select("#lines").append("svg").attr("viewBox", [0, 0, LW, LH]);
  const gridG = lineSvg.append("g").attr("class", "axis grid").attr("transform", `translate(${lm.l},0)`);
  lineSvg.append("g").attr("class", "axis").attr("transform", `translate(0,${LH - lm.b})`)
    .call(d3.axisBottom(lx).ticks(10).tickFormat(d3.format("d")).tickSizeOuter(0));
  const plotG = lineSvg.append("g");
  const coverG = lineSvg.append("g");
  const annoG = lineSvg.append("g");

  // 10-year centered smoothing per model, then mean + min/max across models
  function smoothSeries(c, scen) {
    const per = c.full[scen].map((arr) => arr.map((_, i) => d3.mean(arr.slice(Math.max(0, i - 5), i + 5))));
    return years.map((y, i) => {
      const v = per.map((a) => a[i]);
      return { y, mean: d3.mean(v), lo: d3.min(v), hi: d3.max(v) };
    }).filter((d) => d.y >= 1900);
  }

  function drawLines() {
    plotG.selectAll("*").remove(); coverG.selectAll("*").remove(); annoG.selectAll("*").remove();
    const s = smoothSeries(sd, state.scen);
    const c = state.city ? smoothSeries(byName.get(state.city), state.scen) : null;
    const all = s.concat(c || []);
    ly.domain([Math.min(-0.5, d3.min(all, (d) => d.lo)), Math.max(2, d3.max(all, (d) => d.hi))]).nice();
    gridG.call(d3.axisLeft(ly).ticks(6).tickSize(-(LW - lm.l - lm.r)).tickFormat((v) => (v > 0 ? "+" : "") + v + "°C"))
      .call((g) => g.select(".domain").remove());

    const area = d3.area().x((d) => lx(d.y)).y0((d) => ly(d.lo)).y1((d) => ly(d.hi));
    const line = d3.line().x((d) => lx(d.y)).y((d) => ly(d.mean));
    const draw = (series, cls) => {
      plotG.append("path").datum(series).attr("class", "band-" + cls).attr("d", area);
      plotG.append("path").datum(series).attr("class", "line-" + cls).attr("d", line);
    };
    draw(s, "sd");
    // before the reveal, only draw the comparison city's past
    if (c) draw(state.revealed ? c : c.filter((d) => d.y <= 2025), "city");

    plotG.append("line").attr("class", "today").attr("x1", lx(2025)).attr("x2", lx(2025)).attr("y1", lm.t).attr("y2", LH - lm.b);
    // reference line: the Paris Agreement's 1.5 C goal (a global target, shown for scale)
    if (ly.domain()[1] > 1.5) {
      plotG.append("line").attr("class", "ref-line").attr("x1", lx(1900)).attr("x2", lx(2100)).attr("y1", ly(1.5)).attr("y2", ly(1.5));
      plotG.append("text").attr("class", "lbl").attr("x", lx(1902)).attr("y", ly(1.5) - 6).text("+1.5 °C: Paris Agreement goal for the planet");
      const mark = (series, cls) => {
        const hit = series.find((d) => d.mean >= 1.5);
        if (!hit) return;
        plotG.append("circle").attr("class", "cross-dot").attr("r", 5).attr("cx", lx(hit.y)).attr("cy", ly(1.5)).style("fill", `var(--${cls})`);
        plotG.append("text").attr("class", "lbl").attr("x", lx(hit.y)).attr("y", ly(1.5) + (cls === "sd" ? 18 : -10))
          .attr("text-anchor", "middle").style("fill", `var(--${cls})`).style("font-weight", 700).text(hit.y);
      };
      mark(s, "sd");
      if (c && state.revealed) mark(c, "city");
    }
    plotG.append("text").attr("class", "lbl").attr("x", lx(2025) + 4).attr("y", lm.t + 10).text("today");

    const endLabel = (series, cls, name) => {
      const last = series[series.length - 1];
      annoG.append("text").attr("class", "lbl").attr("x", lx(2100) + 6).attr("y", ly(last.mean)).attr("dy", "0.35em")
        .style("fill", `var(--${cls})`).style("font-weight", 700).text(name);
    };

    if (c && !state.revealed) {
      // the city's future stays hidden until the reader commits to a guess
      endLabel(s, "sd", "San Diego");
      const now = c.find((d) => d.y === 2025);
      coverG.append("text").attr("class", "lbl").attr("x", lx(2025) + 10).attr("y", ly(now.mean) - 10)
        .style("fill", "var(--city)").style("font-size", "14px").style("font-weight", 700)
        .text(`${state.city}: ? Make your guess, then press Reveal`);
      d3.select("#result").html("");
    } else {
      endLabel(s, "sd", "San Diego");
      if (c) endLabel(c, "city", state.city);
    }

    if (c && state.revealed) {
      const actual = warming(byName.get(state.city), state.scen, 2100) - warming(sd, state.scen, 2100);
      const guess = +guessInput.property("value");
      const sdEnd = warming(sd, state.scen, 2100);
      // dashed marker where the reader's guess would put the city
      annoG.append("line").attr("class", "guess-mark").attr("x1", lx(2088)).attr("x2", lx(2100))
        .attr("y1", ly(sdEnd + guess)).attr("y2", ly(sdEnd + guess));
      annoG.append("text").attr("class", "lbl").attr("x", lx(2088) - 4).attr("y", ly(sdEnd + guess)).attr("dy", "-0.4em")
        .attr("text-anchor", "end").text("your guess");
      const err = Math.abs(guess - actual);
      const verdict = err <= 0.3 ? "Spot on!" : err <= 0.8 ? "Close." : guess < actual ? "It warms more than you thought." : "It warms less than you thought.";
      d3.select("#result").html(`${verdict} By 2081–2100, <strong>${state.city}</strong> warms <strong>${fmt1(actual)}</strong> compared with San Diego. You guessed ${fmt1(guess)}.`);
    }
    if (!c) {
      endLabel(s, "sd", "San Diego");
      d3.select("#result").html("Pick a city to compare with San Diego.");
    }
    d3.select("#reveal").property("disabled", !c || state.revealed);
  }

  function selectCity(name, scroll) {
    state.city = name;
    state.revealed = false;
    select.property("value", name || "");
    updateMap();
    drawLines();
    if (scroll && name) document.getElementById("guess").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---------- controls
  d3.selectAll(".seg button").on("click", function () {
    state.scen = this.dataset.scen;
    d3.selectAll(".seg button").attr("aria-checked", function () { return this.dataset.scen === state.scen; });
    updateHook(); updateMap(); drawLines();
  });
  let timer = null;
  const stop = () => { if (timer) { timer.stop(); timer = null; } d3.select("#play").html("&#9654;").attr("aria-label", "Play"); };
  d3.select("#year").on("input", function () { stop(); state.year = +this.value; updateMap(); });
  d3.select("#play").on("click", () => {
    if (timer) return stop();
    if (state.year >= 2100) state.year = 1950;
    d3.select("#play").html("&#10074;&#10074;").attr("aria-label", "Pause");
    timer = d3.interval(() => {
      state.year = Math.min(2100, state.year + 2);
      d3.select("#year").property("value", state.year);
      updateMap();
      if (state.year >= 2100) stop();
    }, 120);
  });

  updateHook();
  fillFacts();
  drawDumbbell();
  updateMap();
  drawLines();
}

function showTip(event, html) {
  tip.html(html).attr("hidden", null);
  const { width, height } = tip.node().getBoundingClientRect();
  let x = event.clientX + 14, y = event.clientY + 14;
  if (x + width > window.innerWidth - 8) x = event.clientX - width - 14;
  if (y + height > window.innerHeight - 8) y = event.clientY - height - 14;
  tip.style("left", x + "px").style("top", y + "px");
}
function hideTip() { tip.attr("hidden", true); }
