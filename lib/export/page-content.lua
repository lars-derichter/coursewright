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
--   local path is left out and its alt text stays. The page's markdown has each
--   by its path in the project behind a mark, and the list says which mark, and
--   which file each path is. An address on the web makes pandoc ask for it, from
--   the machine of whoever exports, so only one over `https:` is let through,
--   and only when what comes back is an image.
-- * A block of HTML. It reaches no writer, and pandoc drops it with everything
--   in it, so its text is put back: the summary of a `<details>`, the cells of
--   a table kept as HTML.
-- * `<br>`, `<sub>`, `<sup>` and `<kbd>` in a line of text. No writer takes
--   HTML, so each becomes pandoc's own element for it, which the style then
--   shows as it shows any other; every other tag is dropped and its text stays.
--   Here rather than in filter.lua, so a course with a copy of that has it too.
-- * `~one~`, struck through in GitHub Flavored Markdown as `~~two~~` is, which
--   is all pandoc's reader knows.
-- * A heading of the first level in a quote, a list or a footnote, where the
--   page break a style puts above one stops Typst.
-- * `<img>`, in a line of text or in a block of HTML, becomes pandoc's image,
--   with the width and height it gives, and is then held to the list as any.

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

-- Elements whose text no reader of the page sees.
local HIDDEN = { "script", "style", "template" }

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

-- The tags `inline_html` below has an element for.
local KEPT = { br = true, sub = true, sup = true, kbd = true }

-- The name of a tag, and whether it closes: "sub", false for `<SUB class="x">`.
local function tag_of(html)
  local slash, name = html:match("^<(/?)(%a[%w-]*)[^<>]*>$")
  if name then return name:lower(), slash == "/" end
end

-- A block of HTML without its comments and what is in HIDDEN.
local function visible_html(html)
  local text = html:gsub("<!%-%-.-%-%->", ""):gsub("<!%-%-.*$", "")
  for _, name in ipairs(HIDDEN) do
    local tag = any_case(name)
    text = text
      :gsub("<" .. tag .. "%f[^%w].-</" .. tag .. "%s*>", "\n\n")
      :gsub("<" .. tag .. "%f[^%w].*$", "")
  end
  return text
end

-- What `&…;` stands for in a `<pre>` or in an attribute. Any other is left as typed.
local ENTITIES = { lt = "<", gt = ">", amp = "&", quot = '"', apos = "'", nbsp = " " }

local function entity(name)
  local number = name:match("^#(%d+)$") or name:match("^#[xX](%x+)$")
  if not number then return ENTITIES[name] end
  local code = tonumber(number, name:match("^#%d") and 10 or 16)
  if code and code > 0 and code < 0xD800 then return utf8.char(code) end
end

-- Text as pandoc has it, in words and spaces.
local function words(text)
  local inlines = pandoc.Inlines({})
  for word in text:gmatch("%S+") do
    if #inlines > 0 then inlines:insert(pandoc.Space()) end
    inlines:insert(pandoc.Str(word))
  end
  return inlines
end

-- A size as `width` and `height` give one: a number of pixels, or a percentage.
-- Nothing else goes on, since a writer may paste it into its source.
local function size_of(value)
  local number, unit = value:match("^(%d+)(%%?)$")
  if number then return number .. (unit == "%" and unit or "px") end
end

-- The image an `<img>` stands for. `rewriteHtmlImages` in ./preprocess.js has
-- written the tag: each attribute in double quotes, escaped, and no `src` where
-- the image is not to be embedded.
local function html_image(tag)
  local function attribute(name)
    return (tag:match("%s" .. name .. '="([^"]*)"') or ""):gsub("&(#?%w+);", entity)
  end
  local size = {}
  for _, name in ipairs({ "width", "height" }) do
    size[name] = size_of(attribute(name))
  end
  return pandoc.Image(
    words(attribute("alt")),
    attribute("src"),
    attribute("title"),
    pandoc.Attr("", {}, size)
  )
end

local IMAGE_IN_BLOCK = "html_image:"

-- Text of a block of HTML as markdown for it. A browser shows `[a](b.md)`,
-- `**bold**` or `https://…` there as those characters, since no markdown is read
-- until a blank line ends the block. An entity is one in both.
local function as_typed(text)
  return (text
    :gsub("%p", "\\%0")
    :gsub("\\&(%w+)\\;", "&%1;")
    :gsub("\\&\\#(%w+)\\;", "&#%1;")
    -- Two spaces at the end of a line would break it.
    :gsub("[ \t]+\n", "\n"))
end

-- The text in visible HTML, one paragraph per block-level element, with the
-- tags in KEPT still in it, bare, and each image as one of markdown whose
-- address is its number in the second answer. In markdown, so that one by itself
-- is the figure it is outside a block of HTML.
local function html_text(html)
  local images = {}
  local function put(tag)
    local name, closes = tag_of(tag)
    if name == "img" then
      table.insert(images, html_image(tag))
      local alt = pandoc.utils.stringify(images[#images].caption):gsub("%p", "\\%0")
      return "![" .. alt .. "](" .. IMAGE_IN_BLOCK .. #images .. ")"
    end
    if KEPT[name] then return (closes and "</" or "<") .. name .. ">" end
    return INLINE[name] and "" or "\n\n"
  end
  local parts, from = {}, 1
  for first, tag, after in html:gmatch("()(</?%a[%w-]*[^<>]*>)()") do
    table.insert(parts, as_typed(html:sub(from, first - 1)))
    table.insert(parts, put(tag))
    from = after
  end
  table.insert(parts, as_typed(html:sub(from)))
  local text = table.concat(parts)
  -- Indentation is the HTML's own, and four spaces would make a code block.
  text = ("\n" .. text):gsub("\n[ \t]+", "\n")
  -- A tag alone on its line opens a block of HTML that takes in the lines under
  -- it, and with them their text. Joined to the next line it is part of a text.
  return text:gsub("(\n</?%a+>)[ \t]*\n(%S)", "%1 %2"), images
end

local function read_text(text)
  if not text:match("%S") then return pandoc.Blocks({}) end
  return pandoc.read(text, {
    format = "commonmark",
    extensions = PANDOC_READER_OPTIONS.extensions,
  }).blocks
end

-- The exporter's list, the path a page's markdown has to the file it stands for,
-- or nil when it gave none (the sample); and what the exporter writes before
-- such a path, without which the path is one the page itself wrote.
local approved_images = nil
local exporter_mark = nil

-- A text without the mark. The mark is for this filter alone, and it is another
-- one in every export. The exporter reads a page with another parser than
-- pandoc (./mask.js), and where the two differ on what is code it writes its path
-- for an image into some: a fence right under a note that ends in a label without
-- an address, `[a]:`. There the path prints, as do the target of a link and the
-- text beside it that a page made of one.
local function unmarked(text)
  if exporter_mark == nil or not text:find(exporter_mark, 1, true) then return nil end
  return (text:gsub(exporter_mark:gsub("%p", "%%%0"), ""))
end

-- Of an element that is left with one once the images have been read.
local function without_mark(el)
  local changed = false
  for _, field in ipairs({ "text", "target" }) do
    local value = type(el[field]) == "string" and unmarked(el[field])
    if value then
      el[field] = value
      changed = true
    end
  end
  if changed then return el end
end

local WITHOUT_MARK = {
  Str = without_mark,
  Code = without_mark,
  CodeBlock = without_mark,
  Link = without_mark,
}

-- Where `fetched` notes each image it hands to a PDF: beside the exporter's
-- list, under the name ../image-faults.js reads it by (`FETCHED_LIST`).
local fetched_list = nil

local function capture_images(meta)
  local list = meta["page-images"]
  if not list then return nil end
  -- A defaults file may name one too, and pandoc then has a list of both. The
  -- exporter's comes last, from the command line. It takes the name out of the
  -- file it reads itself, and not out of one a `defaults:` line there brings in.
  if pandoc.utils.type(list) == "List" then list = list[#list] end
  meta["page-images"] = nil
  approved_images = {}
  fetched_list = pandoc.utils.stringify(list):gsub("[^/\\]+$", "fetched-images.txt")
  local file = assert(io.open(pandoc.utils.stringify(list), "rb"))
  exporter_mark = file:read("l")
  for name, path in (file:read("a") or ""):gmatch("([^\n]+)\n([^\n]+)") do
    approved_images[name] = path
  end
  file:close()
  return meta
end

-- An address that needs no file of the course: the first of the two is fetched,
-- and the second is the image itself.
local function is_taken_as_written(src)
  local lower = src:lower()
  return lower:match("^https://") or lower:match("^data:")
end

-- An address elsewhere: a host, or a scheme of more than the one letter of a
-- Windows drive. `file:` names a path.
local function is_elsewhere(src)
  local scheme = src:lower():match("^(%a[%w+.-]+):")
  return scheme and scheme ~= "file" or src:match("^//[^/?]")
end

-- The page an image is in, by the heading the exporter writes above each.
local current_page = nil

local function page_title(el)
  if el.t ~= "Header" then return nil end
  local last = el.content[#el.content]
  if last and last.t == "Str" and last.text:match("^{#sec%-") then
    return (pandoc.utils.stringify(el.content):gsub("%s*{#sec%-[^{}]*}$", ""))
  end
end

-- A line without the control characters of the page's in it, C1 included. By
-- their bytes: `%c` goes by the C library, which on macOS takes half of the bytes
-- of `’`, `–` and `À` for control characters.
local function printable(line)
  return (line:gsub("\xC2[\x80-\x9F]", ""):gsub("[\0-\31\127]", ""))
end

-- One line to the author.
local function say(line)
  io.stderr:write("[export] " .. printable(line) .. "\n")
end

-- The page a line is about, as it goes in one.
local function where()
  return current_page and ' of the page "' .. current_page .. '"' or ""
end

-- An address as a line shows it: without the exporter's mark, and with no more
-- of a `data:` address than says what it is.
local function shown(src)
  local address = unmarked(src) or src
  if address:lower():match("^data:") and #address > 60 then
    address = address:sub(1, 40) .. "…"
  end
  return address
end

-- An image that is left out, and why.
local function report(src, reason)
  reason = reason
    or is_elsewhere(src) and "An export fetches one from an https:// address only."
    or "It is not a file of the course the page links by a relative path."
  say("Left out an image" .. where() .. ": " .. shown(src) .. ". " .. reason)
end

-- The name an image of the course goes by in a Word export, its path in the
-- project. For a Word that shows no SVG, pandoc makes a PNG of one and keeps it
-- under the name of the SVG with `.png` behind it. A course can have a file of
-- that name, and the document then got the rendering in its place. So an image
-- whose name with `.png` behind it is taken gets a query behind its own, which
-- is no part of a path: `drawing.svg?1`.
local function word_name(name)
  local free, n = name, 0
  while approved_images[free .. ".png"] or (n > 0 and approved_images[free]) do
    n = n + 1
    free = name .. "?" .. n
  end
  return free
end

-- The types `type_of` knows by how a file of them begins. Not SVG, which it
-- knows too: a drawing can be compressed, and is one all the same.
local KNOWN_BY_BYTES = {
  { "^\x89PNG\r\n\x1A\n", "image/png" },
  { "^\xFF\xD8\xFF", "image/jpeg" },
  { "^GIF8", "image/gif" },
  { "^RIFF....WEBP", "image/webp" },
  { "^BM", "image/bmp" },
  { "^II%*\0", "image/tiff" },
  { "^MM\0%*", "image/tiff" },
}

-- Whether a file of this type is one `type_of` knows for sure.
local function is_known_by_bytes(mime)
  for _, kind in ipairs(KNOWN_BY_BYTES) do
    if kind[2] == mime then return true end
  end
  return false
end

-- The type of an image by how its bytes begin.
local function type_of(contents)
  for _, kind in ipairs(KNOWN_BY_BYTES) do
    if contents:match(kind[1]) then return kind[2] end
  end
  -- An SVG by its first element, after what XML may put before one. A page of
  -- HTML with a drawing in it is no image.
  -- A document type may hold declarations of its own in brackets, as a
  -- drawing saved by Illustrator has them.
  local doctype = "^<![Dd][Oo][Cc][Tt][Yy][Pp][Ee]%s+[Ss][Vv][Gg]"
  local head = contents:sub(1, 65536):gsub("^\xEF\xBB\xBF", "")
  local n
  repeat
    head, n = head:gsub("^%s+", "")
    for _, before in ipairs({
      "^<%?.-%?>",
      "^<!%-%-.-%-%->",
      doctype .. "[^%[>]*%b[]%s*>",
      doctype .. "[^>]*>",
    }) do
      local count
      head, count = head:gsub(before, "")
      n = n + count
    end
  until n == 0
  if head:match("^<svg[%s>]") then return "image/svg+xml" end
end

-- Images all the same, as a phone, a web server or a drawing program gives one,
-- but none a PDF or a Word document shows, so `type_of` has no type for them.
local SHOWN_NOWHERE = {
  { "^....ftypavi", "an AVIF" },
  { "^....ftyphei", "a HEIC" },
  { "^....ftypmif", "a HEIC" },
  { "^\0\0\1\0[^\0]", "an ICO" },
  { "^8BPS\0", "a PSD" },
  { "^\0\0\0\x0CjP  \r\n", "a JPEG 2000" },
  { "^\xFF\x4F\xFF\x51", "a JPEG 2000" },
}

local function shown_nowhere(contents)
  for _, kind in ipairs(SHOWN_NOWHERE) do
    if contents:match(kind[1]) then return kind[2] end
  end
end

-- Why the document cannot show an image of these bytes, by its type as
-- `type_of` has it, or nil. Typst reads no BMP and no TIFF, and stopped at one
-- under a name of pandoc's own.
local function no_format(kind, contents)
  local other = not kind and shown_nowhere(contents)
  if not kind and not other then return "What is there is not an image." end
  if not FORMAT:match("docx") then
    other = other or ({ ["image/bmp"] = "a BMP", ["image/tiff"] = "a TIFF" })[kind]
  end
  return other and (
    "It is " .. other .. ", and "
    .. (FORMAT:match("docx") and "a Word document takes a PNG, a JPEG, a GIF, a BMP, a TIFF, "
      or "a PDF takes a PNG, a JPEG, a GIF, ")
    .. "a WebP or an SVG."
  )
end

-- Whether an SVG links to a picture rather than holds it: an `<image>` or an
-- `<feImage>` with an address that is no `data:` one and no part of the drawing
-- itself. Typst loads none, from a disk or from the web, and stops at the first
-- one the drawing uses. One it never uses is rare enough to count as used.
local function links_picture(svg)
  svg = svg:gsub("<!%-%-.-%-%->", ""):gsub("<!%[CDATA%[.-%]%]>", "")
  for name, attributes in svg:gmatch("<([%w_.:-]+)(%s[^<>]*)") do
    local element = name:match("[^:]+$")
    if element == "image" or element == "feImage" then
      for _, quote in ipairs({ '"', "'" }) do
        -- No more of it than tells: a picture the drawing holds is megabytes long.
        local start = attributes:match(
          "[%s:]href%s*=%s*" .. quote .. "%s*(" .. ("[^" .. quote .. "]?"):rep(5) .. ")"
        )
        if start and start ~= "" and not start:match("^#") and start:lower() ~= "data:" then
          return true
        end
      end
    end
  end
  return false
end

-- The names images from the web and in a `data:` address have in a Word export,
-- by address, and with the alt text for the second (`name_key`), and which are
-- given.
local given_names = {}
local is_given = {}

local function is_data(src) return src:lower():match("^data:") ~= nil end

-- What an image from an address is known by: two pictures of the same bytes, each
-- with a description of its own, are two.
local function name_key(el)
  return is_data(el.src) and el.src .. "\n" .. pandoc.utils.stringify(el.caption) or el.src
end

-- The name a picture in a `data:` address goes by in a Word export: its alt
-- text. Pandoc's Word writer puts the name of every picture beside its alt text,
-- as a description, and of one without a name that was the whole of its bytes
-- once more. A space behind it, which no description shows, tells it from a name
-- that is taken, and from an address, which the writer would go and look for.
local function described_name(alt)
  local name = alt
  while pandoc.mediabag.lookup(name) or approved_images[name]
    or approved_images[(name:gsub("%.png$", ""))]
    or (name == alt and (name:match("^%a[%w+.-]*:") or name:match("^[/\\]"))) do
    name = name .. " "
  end
  return name
end

-- The name a drawing from the web goes by in a Word export. Pandoc makes a PNG
-- of every SVG, for a Word that shows none, with `rsvg-convert`. It keeps it,
-- and warns when it cannot make it, under the name of the drawing if that could
-- be the path of a file, and else under the SHA-1 of its bytes, where its Word
-- writer never looks and which tells an author nothing. A web address is none:
-- it has a scheme, two slashes in a row are one in a path, and a `%` or a `..`
-- counts as a path to elsewhere. So the name is what the warning has to say, the
-- page the drawing is first on and its address, without those: the address
-- reads as its escapes spell it, and a `%` that is left, or one in the title of
-- the page, is the wide one. A drawing in a `data:` address has none to say, and
-- goes by its alt text there.
local function drawing_name(el)
  local address
  if is_data(el.src) then
    address = pandoc.utils.stringify(el.caption):gsub("//+", "/")
  else
    address = shown(el.src):gsub("^[Hh][Tt][Tt][Pp][Ss]://", "")
    local decoded = address:gsub("%%(%x%x)", function(hex) return string.char(tonumber(hex, 16)) end)
    if utf8.len(decoded) then address = decoded end
  end
  local text = "of the " .. (current_page and 'page "' .. current_page .. '"' or "document")
    .. (address == "" and "" or ": " .. address)
  text = printable(text):gsub("%%", "％"):gsub("%.%.", "…")
  -- The PNG of a drawing is kept under its name with `.png` behind it, which is
  -- the name another address can spell.
  local name, n = text, 1
  while is_given[name] or is_given[name .. ".png"] do
    n = n + 1
    name = text .. " (" .. n .. ")"
  end
  is_given[name] = true
  is_given[name .. ".png"] = true
  return name
end

-- Whether an export has looked for the program that makes a PNG of an SVG.
local has_looked = false

-- What to install where that program is missing, once. Pandoc's own warning
-- says which drawing goes without, under the name it has from `drawing_name`,
-- and only that the program is not there.
local function look_for_converter()
  if has_looked then return end
  has_looked = true
  if not pcall(pandoc.pipe, "rsvg-convert", { "--version" }, "") then
    say("An SVG from the web goes into the Word document without a PNG beside it, "
      .. "for a program that shows no SVG. Install librsvg, which has the "
      .. "rsvg-convert that makes one, and export again.")
  end
end

-- The most an image from the web may weigh, in MB. Pandoc has no limit of its
-- own to set, so this one comes after the fetch: it keeps the picture out of the
-- document, and not the download from the machine.
local MAX_FETCHED = 20

-- Why a fetch failed, from what pandoc says of it. It gives a server some thirty
-- seconds to begin an answer, which no option of pandoc's changes, and one that
-- has begun as long as it takes.
local function no_answer(message)
  local status = message:match("statusCode = (%d+)")
  if status then return "The server answered " .. status .. "." end
  if message:match("%f[%a]%a+Timeout%s*$") then return "The server did not answer in time." end
  return "It could not be fetched."
end

-- What an address on the web or a `data:` one holds, asked for here, once, and
-- handed to the writer as the image it is. Left to the writer, an address that
-- gave no answer got some twenty lines of pandoc's about the request, and one
-- that answered with a page of HTML stopped the PDF over an image no line
-- named, or went into the Word document as `rId9.shtml`. Nothing else than an
-- image goes into a document from an address a page names.
local function fetched(el)
  local key = name_key(el)
  if given_names[key] then
    el.src = given_names[key]
    return el
  end
  local found, mime, contents = pcall(pandoc.mediabag.fetch, el.src)
  if not found or not contents then
    report(el.src, no_answer(tostring(mime)))
    return el.caption
  end
  if #contents > MAX_FETCHED * 1000000 and not el.src:lower():match("^data:") then
    report(el.src, ("It is %.1f MB, and an export takes one of %d MB at most."):format(
      math.ceil(#contents / 100000) / 10, MAX_FETCHED))
    return el.caption
  end
  local kind = type_of(contents)
  local reason = no_format(kind, contents)
  if reason then
    report(el.src, reason)
    return el.caption
  end
  if not FORMAT:match("docx") then
    -- Typst stops at a drawing that links to a picture, and at an image it
    -- cannot decode, under a name of pandoc's own. The first can be seen here.
    -- The second only Typst finds, so the exporter gets the page and the
    -- address of every image by the name Typst will have for it, the SHA-1 of
    -- its bytes (`fetchedImages` in ./image-faults.js).
    if kind == "image/svg+xml" and links_picture(contents) then
      report(el.src, "It is an SVG that links to a picture instead of holding it, "
        .. "and a PDF shows no such drawing.")
      return el.caption
    end
    local list = fetched_list and io.open(fetched_list, "ab")
    if list then
      local function line(text) return (text:gsub("[\r\n]", " ")) .. "\n" end
      list:write(
        pandoc.utils.sha1(contents) .. "\n", line(current_page or ""), line(shown(el.src))
      )
      list:close()
    end
  end
  -- By what it is, not by what the server or the address calls it: the type
  -- names the file in the document.
  if FORMAT:match("docx") and (kind == "image/svg+xml" or is_data(el.src)) then
    if kind == "image/svg+xml" then
      look_for_converter()
      el.src = drawing_name(el)
    else
      el.src = described_name(pandoc.utils.stringify(el.caption))
    end
    given_names[key] = el.src
  end
  pandoc.mediabag.insert(el.src, kind, contents)
  return el
end

-- Whether a path from a file of the course, by its path in the project
-- (`course/01-intro/_files/a.svg`), leads out of `course/`.
local function leaves_course(address, name)
  local _, depth = name:gsub("/", "")
  depth = depth - 1
  local target = address:gsub("[?#].*$", ""):gsub("%%(%x%x)", function(hex)
    return string.char(tonumber(hex, 16))
  end)
  for part in target:gmatch("[^/\\]+") do
    if part == ".." then
      depth = depth - 1
      if depth < 0 then return true end
    elseif part ~= "." then
      depth = depth + 1
    end
  end
  return false
end

-- The attributes of a drawing that hold an address: an `href`, a `srcset`, and
-- what an `<animate>` or a `<set>` makes of an `href`. Each up to its quote.
local ADDRESSED = {
  "%s(href)%s*=%s*([\"'])", "%s[%w_.-]+:(href)%s*=%s*([\"'])",
  "%s(srcset)%s*=%s*([\"'])", "%s(from)%s*=%s*([\"'])",
  "%s(to)%s*=%s*([\"'])", "%s(values)%s*=%s*([\"'])",
}

-- Each address by itself in the value of such an attribute.
local function addresses_of(attribute, value)
  local several = {}
  if attribute == "values" then
    for address in value:gmatch("[^;]+") do several[#several + 1] = address end
  elseif attribute == "srcset" then
    local from = 1
    while true do
      local _, finish, address = value:find("^[%s,]*([^%s,]%S*)", from)
      if not finish then break end
      local alone = address:gsub(",+$", "")
      several[#several + 1] = alone
      from = finish + 1
      -- The descriptor behind it, `2x`, ends at a comma. One right behind the
      -- address is followed by the next address.
      if alone == address then from = value:find(",", from, true) or #value + 1 end
    end
  else
    several[1] = value
  end
  return several
end

-- The first address in an SVG that is a path of the author's own, if it has
-- one: from the root of a disk, a `file:` address, or a path that leads out of
-- `course/`. `machinePath` in ../convert/svg-links.js asks the same for
-- `validate` and says why; test/helpers/svg-links.js holds the two together.
local function machine_path(svg, name)
  svg = svg:gsub("<!%-%-.-%-%->", "")
  local from = 1
  -- Where each of them is next, looked for again only once it is passed.
  local ahead = {}
  while true do
    local first, start, attribute, quote
    for i, pattern in ipairs(ADDRESSED) do
      if ahead[i] == nil or (ahead[i][1] and ahead[i][1] < from) then
        ahead[i] = { svg:find(pattern, from) }
      end
      if ahead[i][1] and (not first or ahead[i][1] < first) then
        first, start, attribute, quote = table.unpack(ahead[i])
      end
    end
    local finish = first and svg:find(quote, start + 1, true)
    if not finish then return nil end
    from = finish
    -- The tag it stands in, and not the text of the drawing.
    local tag = svg:sub(math.max(1, first - 4096), first):match("^.*(<.*)$") or ""
    local in_text = tag:gsub('"[^"]*"', ""):gsub("'[^']*'", ""):find(">", 1, true)
    -- A picture the drawing holds is megabytes long, and is none of these.
    local is_listed = attribute ~= "href"
    local is_held = not is_listed
      and svg:sub(start + 1, start + 99):lower():match("^%s*data:")
    local value = ""
    if tag ~= "" and not in_text and not is_held then
      value = svg:sub(start + 1, finish - 1):gsub("&(#?%w+);", entity)
    end
    for _, written in ipairs(addresses_of(attribute, value)) do
      local address = written:match("^%s*(.-)%s*$")
      local lower = address:lower()
      local on_disk = lower:match("^%a:[/\\]") or lower:match("^\\") or lower:match("^file:")
        or address:match("^/Users/[^/]+/[^/]") or address:match("^/home/[^/]+/[^/]")
        or address:match("^/Volumes/[^/]+/[^/]")
      local element = tag:match("^<[%w_.-]+:([%w_.-]+)") or tag:match("^<([%w_.-]+)")
      -- An animation goes through anything, a colour or a label, so a path from
      -- the root of a disk is two folders deep there.
      if is_listed then
        on_disk = lower:match("^\\\\") or lower:match("^%a:[/\\]") or lower:match("^file:")
          or address:match("^/[^/%s]+/[^/%s]")
      end
      -- An `<a>` is a link to click, where `/about` is a page of the website and
      -- `/Users/you/a` is not.
      if on_disk then return address, element end
      if is_listed and address:match("^/") then address = "" end
      if element ~= "a" and not address:match("^#") and address ~= "" then
        if address:match("^/[^/]") or address == "/" then return address, element end
        local is_web = address:match("^//") or address:match("^%a[%w+.-]*:")
        if not is_web and leaves_course(address, name) then return address, element end
      end
    end
  end
end

-- Pandoc's Word writer puts the address of an image in the document, beside its
-- alt text, and the path of a file starts with the author's own folders. So a
-- Word export gets the file under the path the page's markdown has for it. A
-- PDF takes the path itself: pandoc copies the file, under a name that is a
-- hash, before Typst sees it.
local function embedded(el, name)
  -- Pandoc decodes an address before it opens the file.
  el.src = approved_images[name]:gsub("%%", "%%25")
  if FORMAT:match("docx") then
    local found, mime, contents = pcall(pandoc.mediabag.fetch, el.src)
    -- A file that is not there keeps its path, for the warning pandoc gives as
    -- it writes the alt text in the image's place.
    if found and contents then
      -- Pandoc has the type from the extension, and an empty one for a file
      -- without. The picture then went into the document as a program library,
      -- `rId9.so`, which Word has nothing to show for. Given none, pandoc
      -- finds a type itself; the empty one is no type a document may hold.
      local kind = type_of(contents)
      if mime == "" then mime = kind end
      -- An image no document shows, under its own name or another: an ICO, a
      -- PSD. Pandoc has no type for a JPEG 2000 or a HEIC, so those went in as
      -- `rId9.so` too. A PDF export stops at each and names it.
      if not kind and shown_nowhere(contents) then
        report(name, no_format(kind, contents))
        return el.caption
      end
      -- A name that says PNG over a file that is none, a text or a page of
      -- HTML: Word shows an empty frame for it and says nothing. A PDF export
      -- stops at such a file and names it.
      if is_known_by_bytes(mime) then
        if not kind then
          report(name, "Its file is not an image, whatever its name says.")
          return el.caption
        end
        -- And a PNG that is named `.jpg` goes in as the PNG it is.
        mime = kind
      end
      -- Word keeps the SVG as it is, and with it the name of whoever drew it,
      -- in a path that shows no picture on any other machine. A PDF export
      -- stops at such a drawing.
      local linked, element
      if kind == "image/svg+xml" then linked, element = machine_path(contents, name) end
      if linked then
        -- A picture can be embedded. A style sheet or a link to click cannot.
        local is_picture = element == "image" or element == "feImage"
        say("The image " .. name .. where() .. " links to a file by a path on a computer, "
          .. linked .. ", and the Word document carries that path. "
          .. (is_picture and "Embed the picture in the SVG" or "Take the path out of the SVG")
          .. ", or save the drawing as a PNG.")
      end
      el.src = word_name(name)
      pandoc.mediabag.insert(el.src, mime, contents)
    end
  end
  return el
end

-- The path of an image the exporter wrote, as the list has it, or nil.
local function exported_name(src)
  if src:sub(1, #exporter_mark) ~= exporter_mark then return nil end
  local name = src:sub(#exporter_mark + 1):gsub("%%(%x%x)", function(hex)
    return string.char(tonumber(hex, 16))
  end)
  return approved_images[name] and name
end

-- An image without its attributes but the size `html_image` gives one.
local function only_size(el)
  local size = {}
  for _, name in ipairs({ "width", "height" }) do
    local value = el.attributes[name] or ""
    if value:match("^%d+px$") or value:match("^%d+%%$") then size[name] = value end
  end
  el.attributes = size
  return el
end

local function image(el)
  if el.src == "" then return el.caption end
  if approved_images == nil then return only_size(el) end
  if is_taken_as_written(el.src) then return fetched(only_size(el)) end
  local name = exported_name(el.src)
  if name then return embedded(only_size(el), name) end
  report(el.src)
  return el.caption
end

-- Every image of the document, page by page, and those of its own title.
local function images_by_page(doc)
  doc.meta = pandoc.Pandoc({}, doc.meta):walk({ Image = image }).meta
  for i, block in ipairs(doc.blocks) do
    current_page = page_title(block) or current_page
    doc.blocks[i] = block:walk({ Image = image })
  end
  return doc
end

local GUARD = {
  Div = div,
  Header = header,
  Span = no_attributes,
  Code = no_attributes,
  CodeBlock = code_block,
  Link = no_attributes,
  Figure = no_attributes,
  Table = no_attributes,
}

-- A `<pre>` is code to every reader of the page, its lines and spaces
-- included: the tags in it go, and the rest is the text as the browser shows it.
local function preformatted(html)
  local code = html
    :gsub("^<[^<>]*>\r?\n?", "")
    :gsub("</[Pp][Rr][Ee]%s*>$", "")
    :gsub("</?%a[%w-]*[^<>]*>", "")
    :gsub("&(#?%w+);", entity)
    :gsub("\r?\n$", "")
  return code:match("%S") and pandoc.CodeBlock(code) or nil
end

local function html_prose(html)
  local text, images = html_text(html)
  return read_text(text):walk({
    -- What still reads as HTML after its tags are gone has no text to give.
    RawBlock = function() return {} end,
    Image = function(el)
      return images[tonumber(el.src:match("^" .. IMAGE_IN_BLOCK .. "(%d+)$"))]
    end,
  })
end

local function raw_block(el)
  if el.format ~= "html" then return {} end
  local html = visible_html(el.text)
  local blocks = pandoc.Blocks({})
  local from = 1
  while true do
    local open = html:find("<[Pp][Rr][Ee]%f[^%w]", from)
    if not open then break end
    blocks:extend(html_prose(html:sub(from, open - 1)))
    -- A blank line in a `<pre>` inside another block ends that block, so this
    -- one can have no end here: what there is of it is code all the same.
    local _, close = html:find("</[Pp][Rr][Ee]%s*>", open)
    close = close or #html
    local code = preformatted(html:sub(open, close))
    if code then blocks:insert(code) end
    from = close + 1
  end
  blocks:extend(html_prose(html:sub(from)))
  return blocks
end

local function raw_inline(el)
  if el.format ~= "html" then return {} end
end

local function is_space(el)
  return el ~= nil and (el.t == "Space" or el.t == "SoftBreak")
end

local function trimmed(inlines)
  while is_space(inlines[1]) do inlines:remove(1) end
  while is_space(inlines[#inlines]) do inlines:remove() end
  return inlines
end

local ELEMENTS = {
  sub = pandoc.Subscript,
  sup = pandoc.Superscript,
  -- As code, which every style has a look for; Word has no other for a key.
  kbd = function(content)
    return pandoc.Code(pandoc.utils.stringify(trimmed(content)))
  end,
}

-- Where the element opened at `first` closes, counting those of its own name
-- inside it, or nil.
local function closing(inlines, first, name)
  local depth = 0
  for i = first, #inlines do
    local el = inlines[i]
    if el.t == "RawInline" then
      local other, closes = tag_of(el.text)
      if other == name then
        depth = depth + (closes and -1 or 1)
        if depth == 0 then return i end
      end
    end
  end
end

-- The HTML in a run of text. A tag without its other half is dropped like any
-- tag that is not in KEPT.
local function inline_html(inlines)
  local out = pandoc.Inlines({})
  local i = 1
  while i <= #inlines do
    local el = inlines[i]
    if el.t ~= "RawInline" then
      out:insert(el)
    else
      local name, closes = tag_of(el.text)
      local last = ELEMENTS[name] and not closes and closing(inlines, i, name)
      if name == "img" then
        out:insert(html_image(el.text))
      elseif last then
        local content = pandoc.Inlines({})
        for j = i + 1, last - 1 do content:insert(inlines[j]) end
        content = inline_html(content)
        i = last
        if content:find_if(function(inline) return not is_space(inline) end) then
          out:insert(ELEMENTS[name](content))
        else
          -- A key with nothing on it: of the spaces in it and around it one stays.
          if #content > 0 and not is_space(out[#out]) then out:insert(pandoc.Space()) end
          while is_space(out[#out]) and is_space(inlines[i + 1]) do i = i + 1 end
        end
      elseif name == "br" and not closes then
        -- Spaces around a break are nothing in HTML; Word would print them.
        while is_space(out[#out]) do out:remove() end
        out:insert(pandoc.LineBreak())
        while is_space(inlines[i + 1]) do i = i + 1 end
      end
    end
    i = i + 1
  end
  return out
end

-- A `<br>` that ends a paragraph or opens it breaks no line in a browser.
local function trim_breaks(el)
  local content = el.content
  while content[1] and content[1].t == "LineBreak" do content:remove(1) end
  while #content > 0 and content[#content].t == "LineBreak" do content:remove() end
  el.content = content
  return el
end

-- What stands on one side of a run of tildes, as the website's reader tells them
-- apart: "space" for white space and the end of the text, "mark" for
-- punctuation and for any other element, and nil for a letter or a digit.
local function side(character)
  if character == nil or character:match("^%s$") or character == "\u{A0}" then return "space" end
  if character:match("^%p$") then return "mark" end
  local code = utf8.codepoint(character)
  -- Latin-1 signs, dashes and quotation marks, currency, arrows and symbols,
  -- the marks of Chinese and Japanese. Not every one Unicode has.
  if (code > 0xA0 and code < 0xC0 and code ~= 0xAA and code ~= 0xB5 and code ~= 0xBA)
    or code == 0xD7 or code == 0xF7
    or (code >= 0x2010 and code <= 0x206F) or (code >= 0x20A0 and code <= 0x20CF)
    or (code >= 0x2190 and code <= 0x2BFF) or (code >= 0x3001 and code <= 0x3020)
  then
    return "mark"
  end
end

local function side_of(el, last)
  if el == nil or is_space(el) or el.t == "LineBreak" then return "space" end
  if el.t ~= "Str" then return "mark" end
  return side(el.text:match(last and "[^\128-\191][\128-\191]*$" or "^" .. utf8.charpattern))
end

-- `markTildes` in ./preprocess.js writes this behind a tilde that is text.
local function is_text_mark(el)
  return el ~= nil and el.t == "RawInline" and el.text == "<!---->"
end

-- It writes it in code as well where it does not know code for what it is, as
-- `unmarked` says; there it would print.
local function without_text_marks(el)
  el.text = el.text:gsub("([~;])<!%-%-%-%->", "%1")
  return el
end

-- Strike through what is between two single tildes. The rules are those of the
-- website's reader: a tilde opens before a letter or an element, closes after
-- one, and pairs with the nearest one open.
local function strike(inlines)
  -- The text in pieces, each tilde by itself in one of its own.
  local pieces, tildes = pandoc.Inlines({}), {}
  for i, el in ipairs(inlines) do
    if el.t == "Str" and el.text:find("~", 1, true) then
      local escaped = is_text_mark(inlines[i + 1])
      for text, run in (el.text .. "~"):gmatch("([^~]*)(~+)") do
        if text ~= "" then pieces:insert(pandoc.Str(text)) end
        pieces:insert(pandoc.Str(run))
        if run == "~" then tildes[#pieces] = true end
      end
      -- The run at the end has the tilde added above.
      local rest = pieces[#pieces].text:sub(2)
      pieces:remove()
      tildes[#pieces + 1] = nil
      if rest ~= "" then
        pieces:insert(pandoc.Str(rest))
        tildes[#pieces] = rest == "~" and not escaped or nil
      end
    else
      pieces:insert(el)
    end
  end
  if next(tildes) == nil then return nil end

  local out, open, struck = pandoc.Inlines({}), {}, false
  for i, el in ipairs(pieces) do
    out:insert(el)
    if tildes[i] then
      local before, after = side_of(pieces[i - 1], true), side_of(pieces[i + 1], false)
      local opens = after == nil or (after == "mark" and before ~= nil)
      local closes = before == nil or (before == "mark" and after ~= nil)
      if closes and #open > 0 then
        local from = table.remove(open)
        local content = pandoc.Inlines({})
        for j = from + 1, #out - 1 do content:insert(out[j]) end
        while #out >= from do out:remove() end
        out:insert(pandoc.Strikeout(content))
        struck = true
      elseif opens then
        table.insert(open, #out)
      end
    end
  end
  return struck and out or nil
end

-- Not in the title of a page, which is text, nor in an address that is a link
-- by itself; and not in a block of HTML, which is no markdown yet.
local function strike_single(doc)
  doc.blocks = doc.blocks:walk({
    traverse = "topdown",
    Header = function(el)
      local last = el.content[#el.content]
      if last and last.t == "Str" and last.text:match("^{#sec%-") then return el, false end
    end,
    Link = function(el)
      if pandoc.utils.stringify(el.content) == el.target then return el, false end
    end,
    Inlines = strike,
    Code = without_text_marks,
    CodeBlock = without_text_marks,
  })
  return doc
end

-- Two characters that Typst reads as one thing where they meet in a text: `--`
-- is a dash, `...` an ellipsis, `-?` a soft hyphen, and `//` starts a comment.
local SIGNS = { ["--"] = true, [".."] = true, ["-?"] = true, ["//"] = true }

-- Whether the Typst writer of this pandoc writes the first three so that they
-- print as typed, and a full stop behind an element so that it is one: Typst
-- takes `#strong[notes].txt` for a field of the element, and stops at it. That
-- of 3.8 does neither. And whether it keeps a hyphen before a number from
-- being a minus sign, which none does so far. Asked of the writer itself, so
-- that no number of a version has to be right.
local function escapes_signs()
  local text = pandoc.Plain({
    pandoc.Strong({ pandoc.Str("a--b-?c..d") }), pandoc.Str(".e"), pandoc.Space(), pandoc.Str("-1"),
  })
  local typst = pandoc.write(pandoc.Pandoc({ text }), "typst")
  return typst:find("[a-\\-b-\\?c.\\.d]\\.e", 1, true) ~= nil, typst:find("\\-1", 1, true) ~= nil
end

-- The texts on either side of a tag that is gone, as in `-<b>-</b>`, in one
-- text again, since the writer looks at each by itself: at two halves of a
-- sign, and at a full stop behind an element with its word in the next text.
local function joined(inlines)
  local out = pandoc.Inlines({})
  for _, el in ipairs(inlines) do
    local last = out[#out]
    if last and last.t == "Str" and el.t == "Str" then
      out[#out] = pandoc.Str(last.text .. el.text)
    else
      out:insert(el)
    end
  end
  return out
end

-- A text with the escapes the writer leaves out: those of the signs, for a
-- pandoc that has none, and that of a hyphen before a number. Typst makes a
-- minus sign of that hyphen where it begins a text, so behind a space, an
-- element or a colon, and not in a word (`UTF-8`) or a date: `-5` printed with
-- a hyphen at the start of a line of the source pandoc wrote and with a minus
-- sign elsewhere. A hyphen behind a letter or a digit of ASCII is left, and
-- one before a character outside it gets the escape too, which costs nothing:
-- `½` is a number to Typst.
local function with_escapes(el, signs, minus)
  local text = el.text
  if not text:find("[-.]") then return nil end
  local out, from = pandoc.Inlines({}), 1
  -- The backslash alone is Typst, and the character stays text: a style's filter
  -- may ask for the text of a label or a heading, and what is raw is not in it.
  -- By itself, since the writer escapes a full stop with a word behind it again.
  local function escape(i)
    if from < i then out:insert(pandoc.Str(text:sub(from, i - 1))) end
    out:insert(pandoc.RawInline("typst", "\\"))
    out:insert(pandoc.Str(text:sub(i, i)))
    from = i + 1
  end
  if signs and text:match("^%..") then escape(1) end
  for i = 1, #text do
    local pair = text:sub(i - 1, i)
    -- The writer of every version knows `//`.
    if signs and SIGNS[pair] and pair ~= "//" then
      escape(i)
    elseif minus and text:sub(i, i) == "-" and text:match("^[0-9\x80-\xFF]", i + 1)
      and (i == 1 or not text:match("^[0-9A-Za-z]", i - 1))
    then
      escape(i)
    end
  end
  if from == 1 then return nil end
  if from <= #text then out:insert(pandoc.Str(text:sub(from))) end
  return out
end

local function signs_as_typed(doc)
  if not FORMAT:match("typst") then return nil end
  local filter = { traverse = "topdown", Inlines = joined }
  local has_signs, has_minus = escapes_signs()
  if not has_signs or not has_minus then
    filter.Str = function(el) return with_escapes(el, not has_signs, not has_minus) end
    -- An address that is a link by itself is no text to the writer, which
    -- writes none for a link whose text is its address and nothing else. An
    -- address in bold is text, and is written.
    filter.Link = function(el)
      local only = el.content[1]
      if #el.content == 1 and only.t == "Str" and only.text == el.target then return el, false end
    end
    -- Nor is the alt text of an image, which is written as it is.
    filter.Image = function(el) return el, false end
  end
  doc.blocks = doc.blocks:walk(filter)
  -- The titles on the cover, and the labels, which a template prints as well.
  -- Any other list or mapping is for a style to read.
  local function walk_texts(texts)
    for name, value in pairs(texts) do
      if pandoc.utils.type(value) == "Inlines" then texts[name] = value:walk(filter) end
    end
    return texts
  end
  walk_texts(doc.meta)
  local labels = doc.meta.labels
  if pandoc.utils.type(labels) == "table" then doc.meta.labels = walk_texts(labels) end
  return doc
end

-- A heading in a quote, an alert, a list item or a footnote is one of the
-- second level at least. The first is the title of a page or of a module: a
-- style starts a new page above it, and Typst stops at a page break in any of
-- those.
local function below_titles(doc)
  local inner = {
    Header = function(el)
      if el.level == 1 then
        el.level = 2
        return el
      end
    end,
  }
  doc.blocks = doc.blocks:map(function(block) return block:walk(inner) end)
  return doc
end

-- The list first, then the HTML, so that what comes out of it passes the guard as well.
return {
  { Meta = capture_images },
  { Pandoc = strike_single },
  { Pandoc = below_titles },
  { RawBlock = raw_block, RawInline = raw_inline },
  { Inlines = inline_html },
  { Para = trim_breaks, Plain = trim_breaks },
  { Pandoc = images_by_page },
  GUARD,
  WITHOUT_MARK,
  { Pandoc = signs_as_typed },
}
