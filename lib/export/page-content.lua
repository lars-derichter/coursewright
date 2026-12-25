-- The guard between course pages and the export's writers.
--
-- Runs before the export style's own filter, in every export, and is not one
-- of the files a style or `sources/export-style/` can replace: a page is not
-- trusted (it can come from a pull or a pull request), while a style is the
-- author's own. `PAGE_READER` in ./pandoc.js already leaves out every
-- extension that hands raw Typst, OpenXML or TeX to a writer. What is left for
-- this filter is what no extension switches off:
--
-- * A fenced div may carry any attribute, and pandoc's Typst writer pastes the
--   value of one named `typst:…` into the source as code, so
--   `::: {typst:fill="read(&quot;/etc/hosts&quot;)"}` read a file into the
--   PDF. Only the attributes the exporter itself writes survive.
-- * A heading's id. The reader has no attributes (braces are text in GitHub
--   Flavored Markdown), so `## Title {#anchor}`, which the exporter writes for
--   its anchors and the website reads as well, is taken apart here.
-- * An image names a file, and pandoc opens the file it names. The exporter
--   resolves the images of a page and lists the ones it lets through; any other
--   local path is left out and its alt text stays.
-- * A block of HTML. It reaches no writer, and pandoc drops it with everything
--   in it, so its text is put back: the summary of a `<details>`, the cells of
--   a table kept as HTML.

-- The attributes lib/export/assemble.js writes, by the class of its div.
local OWN_ATTRIBUTES = {
  ["link-card"] = { "title", "url" },
  attachment = { "name" },
}

local function own_attributes(el)
  local kept = {}
  for _, class in ipairs(el.classes) do
    for _, name in ipairs(OWN_ATTRIBUTES[class] or {}) do
      kept[name] = el.attributes[name]
    end
  end
  return kept
end

local function div(el)
  el.attributes = own_attributes(el)
  return el
end

local function no_attributes(el)
  el.attributes = {}
  return el
end

-- Languages whose usual name is no name to Typst, under the one it knows.
local LANGUAGES = { ["c++"] = "cpp", ["c#"] = "cs", ["f#"] = "fsharp" }

-- ` ```js{1,3} ` and ` ```{=typst} ` give a language of that whole word, and
-- Typst takes no more than a name for one, a letter and then letters, digits,
-- `_` and `-`: it prints the rest into the code, `++` above a block of `c++`.
local function code_block(el)
  local word = (el.classes[1] or ""):lower()
  local language = LANGUAGES[word] or (el.classes[1] or ""):match("^[%a_][%w_%-]*")
  el.classes = language and { language } or {}
  return no_attributes(el)
end

local function header(el)
  local last = el.content[#el.content]
  local id = last and last.t == "Str" and last.text:match("^{#([^{}]+)}$")
  if id then
    el.identifier = id
    el.content:remove()
    local before = el.content[#el.content]
    if before and before.t == "Space" then el.content:remove() end
  end
  el.attributes = {}
  return el
end

-- Elements whose text no reader of the page sees, or that are not prose.
local HIDDEN = { "script", "style", "template", "pre" }

-- Tags that run along in a line of text. Every other tag ends a paragraph.
local INLINE = {}
for name in ([[a abbr b bdi bdo cite code data del dfn em font i img input ins
  kbd label mark q s samp small span strike strong sub sup time tt u var wbr
  ]]):gmatch("%S+") do
  INLINE[name] = true
end

-- `<name` in any case, as a Lua pattern.
local function any_case(name)
  return (name:gsub("%a", function(c) return "[" .. c:upper() .. c .. "]" end))
end

-- The text in a block of HTML, one paragraph per block-level element.
local function html_text(html)
  local text = html:gsub("<!%-%-.-%-%->", ""):gsub("<!%-%-.*$", "")
  for _, name in ipairs(HIDDEN) do
    local tag = any_case(name)
    text = text
      :gsub("<" .. tag .. "%f[^%w].-</" .. tag .. "%s*>", "\n\n")
      :gsub("<" .. tag .. "%f[^%w].*$", "")
  end
  text = text:gsub("</?(%a[%w-]*)[^<>]*>", function(name)
    return INLINE[name:lower()] and "" or "\n\n"
  end)
  -- Indentation is the HTML's own, and four spaces would make a code block.
  return (("\n" .. text):gsub("\n[ \t]+", "\n"))
end

local function read_text(text)
  if not text:match("%S") then return pandoc.Blocks({}) end
  return pandoc.read(text, {
    format = "commonmark",
    extensions = PANDOC_READER_OPTIONS.extensions,
  }).blocks
end

-- The paths in the exporter's list, or nil when it gave none (the sample).
local approved_images = nil

local function capture_images(meta)
  local list = meta["page-images"]
  if not list then return nil end
  meta["page-images"] = nil
  approved_images = {}
  local file = assert(io.open(pandoc.utils.stringify(list), "rb"))
  for path in file:read("a"):gmatch("[^\n]+") do
    approved_images[path:gsub("\\", "/")] = true
  end
  file:close()
  return meta
end

local function is_approved(src)
  if approved_images == nil then return true end
  local lower = src:lower()
  if lower:match("^https?://") or lower:match("^//[^/?]") or lower:match("^data:") then
    return true
  end
  local path = src
    :gsub("%%(%x%x)", function(hex) return string.char(tonumber(hex, 16)) end)
    :gsub("\\", "/")
  return approved_images[path] == true
end

local function image(el)
  if is_approved(el.src) then return no_attributes(el) end
  io.stderr:write(
    "[export] Left out an image that is not a file of the course the page " ..
      "links by a relative path: " .. el.src .. "\n"
  )
  return el.caption
end

local GUARD = {
  Div = div,
  Header = header,
  Span = no_attributes,
  Code = no_attributes,
  CodeBlock = code_block,
  Link = no_attributes,
  Image = image,
  Figure = no_attributes,
  Table = no_attributes,
}

local function raw_block(el)
  if el.format ~= "html" then return {} end
  return read_text(html_text(el.text)):walk({
    -- What still reads as HTML after its tags are gone has no text to give.
    RawBlock = function() return {} end,
  })
end

local function raw_inline(el)
  if el.format ~= "html" then return {} end
end

-- The list first, then the HTML, so that what comes out of it passes the guard as well.
return {
  { Meta = capture_images },
  { RawBlock = raw_block, RawInline = raw_inline },
  GUARD,
}
