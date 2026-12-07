package services

import (
	"regexp"
	"strings"
)

// DecodedCatalogInfo holds deterministic OEM catalog decoding results derived
// from manufacturer ordering-code / part-number conventions.
type DecodedCatalogInfo struct {
	BrandKey      string            `json:"brand_key"`
	BrandName     string            `json:"brand_name"`
	OriginCountry string            `json:"origin_country,omitempty"`
	Series        string            `json:"series,omitempty"`
	PartType      string            `json:"part_type"`
	CategorySlug  string            `json:"category_slug"`
	CategoryPath  []string          `json:"category_path,omitempty"`
	Specs         map[string]string `json:"specs,omitempty"`
	MatchRule     string            `json:"match_rule"`
	Confirmed     bool              `json:"confirmed"`
}

var reLeadingNonAlnum = regexp.MustCompile(`^[^A-Z0-9]+`)
var reABPowerFlex750 = regexp.MustCompile(`^20([FG])([0-9A-Z])([A-Z])([BCDEF])(\d{3}|[A-Z]\d{2})`)
var reABPowerFlex52x = regexp.MustCompile(`^25([AB])([A-Z])(\d+)([A-Z]\d+)`)

// CleanCatalogCode normalizes a SKU/part number and strips corrupt leading
// punctuation (e.g. "-20G2ANC260JA0NNNNN" or "-20G2ANC260JA0NNNNN" -> "20G2ANC260JA0NNNNN").
func CleanCatalogCode(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, "\ufffd", "")
	s = reLeadingNonAlnum.ReplaceAllString(s, "")
	return NormalizeProductModel(s)
}

// DecodeCatalogNumber decodes an industrial automation part number using
// official manufacturer catalog numbering rules.
func DecodeCatalogNumber(brand, rawCode string) DecodedCatalogInfo {
	code := CleanCatalogCode(rawCode)
	if code == "" {
		return DecodedCatalogInfo{}
	}
	brandKey := NormalizeBrandKey(brand)
	if brandKey == "" || brandKey == "unknown" {
		brandKey = inferExtendedBrandKeyFromCode(code)
	}
	if brandKey == "" {
		return DecodedCatalogInfo{}
	}

	brandName := CanonicalBrandName(brandKey)
	if brandName == "" {
		brandName = strings.TrimSpace(brand)
	}
	compact := compactModel(code)
	specs := map[string]string{}
	var partType, series, slug, rule string

	switch brandKey {
	case "siemens":
		partType, series, slug, rule = decodeSiemensCode(code, compact, specs)
	case "allen-bradley":
		partType, series, slug, rule = decodeAllenBradleyCode(code, compact, specs)
	case "schneider":
		partType, series, slug, rule = decodeSchneiderCode(code, compact, specs)
	case "sick":
		partType, series, slug, rule = decodeSICKCode(code, compact, specs)
	case "fanuc":
		partType, series, slug, rule = decodeFANUCCode(code, compact, specs)
	case "bosch-rexroth":
		partType, series, slug, rule = decodeBoschRexrothCode(code, compact, specs)
	case "honeywell":
		partType, series, slug, rule = decodeHoneywellCode(code, compact, specs)
	case "abb":
		partType, series, slug, rule = decodeABBCode(code, compact, specs)
	case "generalelectric":
		partType, series, slug, rule = decodeGECode(code, compact, specs)
	case "festo":
		partType, series, slug, rule = decodeFestoCode(code, compact, specs)
	case "balluff":
		partType, series, slug, rule = decodeBalluffCode(code, compact, specs)
	case "phoenixcontact":
		partType, series, slug, rule = decodePhoenixContactCode(code, compact, specs)
	case "danfoss":
		partType, series, slug, rule = decodeDanfossCode(code, compact, specs)
	case "keyence":
		partType, series, slug, rule = decodeKeyenceCode(code, compact, specs)
	case "turck":
		partType, series, slug, rule = decodeTurckCode(code, compact, specs)
	case "parkerhannifin", "vickers":
		partType, series, slug, rule = decodeParkerVickersCode(code, compact, specs)
	case "bentlynevada":
		partType, series, slug, rule = decodeBentlyNevadaCode(code, compact, specs)
	case "eaton", "cutlerhammer":
		partType, series, slug, rule = decodeEatonCode(code, compact, specs)
	case "mitsubishi":
		partType, series, slug, rule = decodeMitsubishiCode(code, compact, specs)
	case "yaskawa":
		partType, series, slug, rule = decodeYaskawaCode(code, compact, specs)
	case "omron":
		partType, series, slug, rule = decodeOmronCode(code, compact, specs)
	case "lenze":
		partType, series, slug, rule = decodeLenzeCode(code, compact, specs)
	case "leuze":
		partType, series, slug, rule = decodeLeuzeCode(code, compact, specs)
	case "ifm":
		partType, series, slug, rule = decodeIFMCode(code, compact, specs)
	case "pepperlfuchs":
		partType, series, slug, rule = decodePepperlFuchsCode(code, compact, specs)
	case "beckhoff":
		partType, series, slug, rule = decodeBeckhoffCode(code, compact, specs)
	case "br":
		partType, series, slug, rule = decodeBRCode(code, compact, specs)
	case "pilz":
		partType, series, slug, rule = decodePilzCode(code, compact, specs)
	case "yokogawa":
		partType, series, slug, rule = decodeYokogawaCode(code, compact, specs)
	case "fujielectric":
		partType, series, slug, rule = decodeFujiCode(code, compact, specs)
	case "heidenhain":
		partType, series, slug, rule = decodeHeidenhainCode(code, compact, specs)
	case "kollmorgen":
		partType, series, slug, rule = decodeKollmorgenCode(code, compact, specs)
	}

	if partType == "" || IsGenericProductType(partType) {
		return DecodedCatalogInfo{
			BrandKey:      brandKey,
			BrandName:     brandName,
			OriginCountry: BrandOriginCountry(brandKey),
		}
	}

	partType = CanonicalProductType(partType)
	if series != "" {
		specs["Series"] = series
	}
	if slug == "" {
		slug = inferCategorySlugFromPartType(partType)
	}

	catType := canonicalPluralCategoryLabel(partType)
	return DecodedCatalogInfo{
		BrandKey:      brandKey,
		BrandName:     brandName,
		OriginCountry: BrandOriginCountry(brandKey),
		Series:        series,
		PartType:      partType,
		CategorySlug:  slug,
		CategoryPath:  []string{brandName, catType},
		Specs:         specs,
		MatchRule:     rule,
		Confirmed:     true,
	}
}

func inferExtendedBrandKeyFromCode(code string) string {
	compact := compactModel(code)
	switch {
	case strings.HasPrefix(compact, "6ES7"), strings.HasPrefix(compact, "6SL3"), strings.HasPrefix(compact, "6SE6"), strings.HasPrefix(compact, "6SE7"), strings.HasPrefix(compact, "6SN1"), strings.HasPrefix(compact, "6EP"), strings.HasPrefix(compact, "6AV"), strings.HasPrefix(compact, "6GK"), strings.HasPrefix(compact, "6FC"), strings.HasPrefix(compact, "1FK"), strings.HasPrefix(compact, "1FT"), strings.HasPrefix(compact, "1PH"):
		return "siemens"
	case strings.HasPrefix(compact, "20G"), strings.HasPrefix(compact, "20F"), strings.HasPrefix(compact, "20A"), strings.HasPrefix(compact, "25B"), strings.HasPrefix(compact, "22A"), strings.HasPrefix(compact, "22B"), strings.HasPrefix(compact, "1756"), strings.HasPrefix(compact, "1769"), strings.HasPrefix(compact, "1746"), strings.HasPrefix(compact, "1794"), strings.HasPrefix(compact, "2711"):
		return "allen-bradley"
	case strings.HasPrefix(compact, "3HAC"), strings.HasPrefix(compact, "3HNA"), strings.HasPrefix(compact, "3BSE"), strings.HasPrefix(compact, "ACS8"), strings.HasPrefix(compact, "ACS5"):
		return "abb"
	case strings.HasPrefix(compact, "IC693"), strings.HasPrefix(compact, "IC695"), strings.HasPrefix(compact, "IC200"), strings.HasPrefix(compact, "DS200"), strings.HasPrefix(compact, "IS200"):
		return "generalelectric"
	case strings.HasPrefix(compact, "BES0"), strings.HasPrefix(compact, "BOS0"), strings.HasPrefix(compact, "BTL"):
		return "balluff"
	case strings.HasPrefix(compact, "DSBC"), strings.HasPrefix(compact, "VUVG"), strings.HasPrefix(compact, "CPX"):
		return "festo"
	case strings.HasPrefix(compact, "3500/"), strings.HasPrefix(compact, "3300/"), strings.HasPrefix(compact, "3500"):
		return "bentlynevada"
	}
	return inferBrandKeyFromModel(code)
}

func canonicalPluralCategoryLabel(partType string) string {
	switch strings.ToLower(strings.TrimSpace(partType)) {
	case "variable frequency drive":
		return "Variable Frequency Drives"
	case "servo amplifier / drive":
		return "Servo Amplifiers / Drives"
	case "servo motor":
		return "Servo Motors"
	case "spindle motor":
		return "Spindle Motors"
	case "spindle amplifier / drive":
		return "Spindle Amplifiers / Drives"
	case "programmable logic controller":
		return "PLC Controllers"
	case "i/o module":
		return "I/O Modules"
	case "power supply unit":
		return "Power Supplies"
	case "power module":
		return "Power Modules"
	case "operator panel / hmi":
		return "Operator Panels / HMI"
	case "pcb / control board", "control board", "pcb board":
		return "PCB / Control Boards"
	case "encoder / feedback", "encoder", "rotary encoder":
		return "Encoders & Feedback"
	case "photoelectric sensor":
		return "Photoelectric Sensors"
	case "proximity sensor":
		return "Proximity Sensors"
	case "distance sensor":
		return "Distance Sensors"
	case "safety light curtain":
		return "Safety Light Curtains"
	case "safety laser scanner":
		return "Safety Laser Scanners"
	case "safety relay":
		return "Safety Relays"
	case "circuit breaker":
		return "Circuit Breakers"
	case "contactor":
		return "Contactors"
	case "soft starter":
		return "Soft Starters"
	case "communication interface module", "communication processor":
		return "Communication Modules"
	case "industrial network router", "industrial ethernet switch":
		return "Industrial Networking"
	case "cable / connector":
		return "Cables & Connectors"
	case "cooling fan":
		return "Cooling Fans"
	case "pneumatic cylinder":
		return "Pneumatic Cylinders"
	case "solenoid valve":
		return "Solenoid Valves"
	case "sensor":
		return "Sensors"
	case "temperature controller":
		return "Temperature Controllers"
	case "pushbutton / switch":
		return "Pushbuttons & Switches"
	case "terminal block":
		return "Terminal Blocks"
	case "relay":
		return "Relays"
	case "protection relay":
		return "Protection Relays"
	case "condition monitoring module":
		return "Condition Monitoring Modules"
	case "hydraulic valve":
		return "Hydraulic Valves"
	case "cnc control unit":
		return "CNC Control Units"
	case "teach pendant":
		return "Teach Pendants"
	case "line reactor / input choke", "line reactor":
		return "Line Reactors"
	case "output reactor / output choke", "output reactor":
		return "Output Reactors"
	case "output lc / sine-wave filter", "output lc filter":
		return "Output Filters"
	default:
		trimmed := strings.TrimSpace(partType)
		if trimmed == "" {
			return ""
		}
		if strings.HasSuffix(strings.ToLower(trimmed), "s") {
			return trimmed
		}
		return trimmed + "s"
	}
}

// --- Brand Decoders ---

func decodeSiemensCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case strings.HasPrefix(compact, "6ES71"):
		return "I/O Module", "SIMATIC ET 200", "io-modules", "catalog:siemens-et200"
	case strings.HasPrefix(compact, "6ES721"):
		return "Programmable Logic Controller", "SIMATIC S7-1200", "s7-1200-plc", "catalog:siemens-s7-1200"
	case strings.HasPrefix(compact, "6ES722"), strings.HasPrefix(compact, "6ES723"):
		return "I/O Module", "SIMATIC S7-1200 / S7-200", "io-modules", "catalog:siemens-s7-200-io"
	case strings.HasPrefix(compact, "6ES72"):
		return "Programmable Logic Controller", "SIMATIC S7-200 / S7-1200", "plc-controllers", "catalog:siemens-s7-200"
	case strings.HasPrefix(compact, "6ES73"):
		if strings.HasPrefix(compact, "6ES732") || strings.HasPrefix(compact, "6ES733") {
			return "I/O Module", "SIMATIC S7-300", "io-modules", "catalog:siemens-s7-300-io"
		}
		if strings.HasPrefix(compact, "6ES7307") {
			return "Power Supply Unit", "SIMATIC S7-300", "power-supplies", "catalog:siemens-s7-300-ps"
		}
		return "Programmable Logic Controller", "SIMATIC S7-300", "s7-300-plc", "catalog:siemens-s7-300"
	case strings.HasPrefix(compact, "6ES74"):
		if strings.HasPrefix(compact, "6ES7407") {
			return "Power Supply Unit", "SIMATIC S7-400", "power-supplies", "catalog:siemens-s7-400-ps"
		}
		return "Programmable Logic Controller", "SIMATIC S7-400", "s7-400-plc", "catalog:siemens-s7-400"
	case strings.HasPrefix(compact, "6ES75"):
		if strings.HasPrefix(compact, "6ES752") || strings.HasPrefix(compact, "6ES753") {
			return "I/O Module", "SIMATIC S7-1500", "io-modules", "catalog:siemens-s7-1500-io"
		}
		return "Programmable Logic Controller", "SIMATIC S7-1500", "s7-1500-plc", "catalog:siemens-s7-1500"
	case strings.HasPrefix(compact, "6ES76"), strings.HasPrefix(compact, "6ES790"), strings.HasPrefix(compact, "6ES795"), strings.HasPrefix(compact, "6ES7972"), strings.HasPrefix(compact, "6ES5"):
		return "Programmable Logic Controller", "SIMATIC S5 / S7", "plc-controllers", "catalog:siemens-simatic"
	case strings.HasPrefix(compact, "6SL3"):
		return "Servo Amplifier / Drive", "SINAMICS", "servo-amplifiers-drives", "catalog:siemens-sinamics"
	case strings.HasPrefix(compact, "6SE64003CC"):
		return "Line Reactor", "MICROMASTER", "line-reactors", "catalog:siemens-mm-line-reactor"
	case strings.HasPrefix(compact, "6SE64003TC"):
		return "Output Reactor", "MICROMASTER", "output-reactors", "catalog:siemens-mm-output-reactor"
	case strings.HasPrefix(compact, "6SE64003TD"):
		return "Output LC Filter", "MICROMASTER", "output-lc-filters", "catalog:siemens-mm-output-filter"
	case strings.HasPrefix(compact, "6SE64"), strings.HasPrefix(compact, "6SE70"), strings.HasPrefix(compact, "6SE3"):
		return "Variable Frequency Drive", "MICROMASTER / MASTERDRIVES", "variable-frequency-drives", "catalog:siemens-vfd"
	case strings.HasPrefix(compact, "6SN1"):
		return "Servo Amplifier / Drive", "SIMODRIVE 611", "servo-amplifiers-drives", "catalog:siemens-simodrive"
	case strings.HasPrefix(compact, "6RA7"), strings.HasPrefix(compact, "6RA8"):
		return "Servo Amplifier / Drive", "SIMOREG / SINAMICS DC", "servo-amplifiers-drives", "catalog:siemens-dc-drive"
	case strings.HasPrefix(compact, "6EP"):
		return "Power Supply Unit", "SITOP", "power-supplies", "catalog:siemens-sitop"
	case strings.HasPrefix(compact, "6AV"):
		return "Operator Panel / HMI", "SIMATIC HMI", "operator-panels-hmi", "catalog:siemens-hmi"
	case strings.HasPrefix(compact, "6GK"):
		return "Industrial Ethernet Switch", "SCALANCE / SIMATIC NET", "industrial-networking", "catalog:siemens-net"
	case strings.HasPrefix(compact, "6FC"):
		return "CNC Control Unit", "SINUMERIK", "cnc-control-units", "catalog:siemens-sinumerik"
	case strings.HasPrefix(compact, "6FX"):
		return "Cable / Connector", "MOTION-CONNECT", "cables-connectors", "catalog:siemens-motion-connect"
	case strings.HasPrefix(compact, "1FK"), strings.HasPrefix(compact, "1FT"), strings.HasPrefix(compact, "1FL"):
		return "Servo Motor", "SIMOTICS S", "servo-motors", "catalog:siemens-servo-motor"
	case strings.HasPrefix(compact, "1PH"):
		return "Spindle Motor", "SIMOTICS M", "spindle-motors", "catalog:siemens-spindle-motor"
	case strings.HasPrefix(compact, "3RT"):
		return "Contactor", "SIRIUS", "contactors", "catalog:siemens-contactor"
	case strings.HasPrefix(compact, "3RV"), strings.HasPrefix(compact, "3VA"), strings.HasPrefix(compact, "3VL"), strings.HasPrefix(compact, "3WL"), strings.HasPrefix(compact, "5SY"), strings.HasPrefix(compact, "5SL"):
		return "Circuit Breaker", "SIRIUS / SENTRON", "circuit-breakers", "catalog:siemens-breaker"
	case strings.HasPrefix(compact, "3RW"):
		return "Soft Starter", "SIRIUS 3RW", "soft-starters", "catalog:siemens-soft-starter"
	case strings.HasPrefix(compact, "3RH"), strings.HasPrefix(compact, "3RU"), strings.HasPrefix(compact, "3RB"), strings.HasPrefix(compact, "3RN"):
		return "Relay", "SIRIUS", "relays", "catalog:siemens-relay"
	case strings.HasPrefix(compact, "3TK"), strings.HasPrefix(compact, "3SK"):
		return "Safety Relay", "SIRIUS Safety", "safety-relays", "catalog:siemens-safety-relay"
	case strings.HasPrefix(compact, "3SB"), strings.HasPrefix(compact, "3SU"), strings.HasPrefix(compact, "3SE"):
		return "Pushbutton / Switch", "SIRIUS ACT", "pushbuttons-switches", "catalog:siemens-switch"
	case strings.HasPrefix(compact, "7SJ"), strings.HasPrefix(compact, "7UT"), strings.HasPrefix(compact, "7SA"), strings.HasPrefix(compact, "7SD"):
		return "Protection Relay", "SIPROTEC", "protection-relays", "catalog:siemens-siprotec"
	case strings.HasPrefix(compact, "7ML"), strings.HasPrefix(compact, "7MF"), strings.HasPrefix(compact, "7ME"):
		return "Sensor", "SITRANS", "sensors", "catalog:siemens-sitrans"
	}
	return "", "", "", ""
}

func decodeAllenBradleyCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	if m := reABPowerFlex750.FindStringSubmatch(compact); len(m) == 6 {
		seriesName := "PowerFlex 755"
		if m[1] == "F" {
			seriesName = "PowerFlex 753"
		}
		switch m[4] {
		case "B":
			specs["Input voltage"] = "240 V AC (3-Phase)"
		case "C":
			specs["Input voltage"] = "400 V AC (3-Phase)"
		case "D":
			specs["Input voltage"] = "480 V AC (3-Phase)"
		case "E":
			specs["Input voltage"] = "600 V AC (3-Phase)"
		case "F":
			specs["Input voltage"] = "690 V AC (3-Phase)"
		}
		// Decode numeric current rating if 3 digits (e.g. "260" -> "260 A")
		if len(m[5]) == 3 && m[5][0] >= '0' && m[5][0] <= '9' {
			cur := strings.TrimLeft(m[5], "0")
			if cur != "" {
				specs["Rated current"] = cur + " A"
			}
		}
		if m[2] == "2" {
			specs["Enclosure"] = "IP20 / Open Type"
		}
		return "Variable Frequency Drive", seriesName, "variable-frequency-drives", "catalog:ab-powerflex-75x"
	}
	if m := reABPowerFlex52x.FindStringSubmatch(compact); len(m) == 5 {
		seriesName := "PowerFlex 525"
		if m[1] == "A" {
			seriesName = "PowerFlex 523"
		}
		return "Variable Frequency Drive", seriesName, "variable-frequency-drives", "catalog:ab-powerflex-52x"
	}
	switch {
	case hasAnyPrefix(compact, "20F", "20G", "20A", "20B", "20C", "20D", "22A", "22B", "22C", "25A", "25B", "25C", "1336"):
		return "Variable Frequency Drive", "PowerFlex", "variable-frequency-drives", "catalog:ab-powerflex"
	case hasAnyPrefix(compact, "2094", "2098", "2198", "1394"):
		return "Servo Amplifier / Drive", "Kinetix", "servo-amplifiers-drives", "catalog:ab-kinetix-drive"
	case hasAnyPrefix(compact, "MPL", "MPM", "MPF", "MPS", "VPL", "VPF", "TLAR", "TLY"):
		return "Servo Motor", "Kinetix", "servo-motors", "catalog:ab-kinetix-motor"
	case hasAnyPrefix(compact, "1756IB", "1756IF", "1756IH", "1756IM", "1756IA", "1756OB", "1756OF", "1756OA", "1756IR", "1756IT", "1756OW", "1769IA", "1769IF", "1769IM", "1769IQ", "1769OB", "1769OF", "1769OG", "1769OA", "1769OW", "1734IB", "1734OB", "1734IE", "1734OE", "1794IB", "1794OB", "1794IE", "1794OE", "1746IB", "1746OB", "1746NI", "1746NO"):
		return "I/O Module", "Allen-Bradley I/O", "io-modules", "catalog:ab-io"
	case hasAnyPrefix(compact, "1756EN", "1756CN", "1756DH", "1756RM", "1756DNB", "1734AENT", "1794AENT"):
		return "Communication Interface Module", "ControlLogix / POINT I/O", "communication-modules", "catalog:ab-comm"
	case hasAnyPrefix(compact, "1756PA", "1756PB", "1769PA", "1769PB", "1746P", "1606"):
		return "Power Supply Unit", "Allen-Bradley Power", "power-supplies", "catalog:ab-power"
	case hasAnyPrefix(compact, "1756L", "1769L", "1761", "1762", "1763", "1764", "1766", "1768", "1747", "1785", "2080", "5069"):
		return "Programmable Logic Controller", "ControlLogix / CompactLogix / MicroLogix", "plc-controllers", "catalog:ab-plc"
	case hasAnyPrefix(compact, "2711"):
		return "Operator Panel / HMI", "PanelView", "operator-panels-hmi", "catalog:ab-hmi"
	case hasAnyPrefix(compact, "140G", "140M", "1489", "1492"):
		return "Circuit Breaker", "Bulletin 140 / 1489", "circuit-breakers", "catalog:ab-breaker"
	case hasAnyPrefix(compact, "100C", "100K", "100E", "500F", "700"):
		return "Contactor", "Bulletin 100 / 700", "contactors", "catalog:ab-contactor"
	case hasAnyPrefix(compact, "440R", "440G", "440N", "440C"):
		return "Safety Relay", "Guardmaster", "safety-relays", "catalog:ab-safety"
	}
	return "", "", "", ""
}

func decodeSchneiderCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "ATV"):
		return "Variable Frequency Drive", "Altivar", "variable-frequency-drives", "catalog:schneider-altivar"
	case hasAnyPrefix(compact, "ATS"):
		return "Soft Starter", "Altistart", "soft-starters", "catalog:schneider-altistart"
	case hasAnyPrefix(compact, "LXM"):
		return "Servo Amplifier / Drive", "Lexium", "servo-amplifiers-drives", "catalog:schneider-lexium"
	case hasAnyPrefix(compact, "BMH", "BCH", "BSH"):
		return "Servo Motor", "Lexium", "servo-motors", "catalog:schneider-motor"
	case hasAnyPrefix(compact, "140DDI", "140DDO", "140DAI", "140DAO", "140ACI", "140ACO", "140ARI", "140ATI", "BMXDDI", "BMXDDO", "BMXAMI", "BMXAMO", "TM2D", "TM3D"):
		return "I/O Module", "Modicon", "io-modules", "catalog:schneider-io"
	case hasAnyPrefix(compact, "140CPS", "BMXCPS", "ABL"):
		return "Power Supply Unit", "Modicon / Phaseo", "power-supplies", "catalog:schneider-power"
	case hasAnyPrefix(compact, "140CPU", "140NOE", "TSX", "TWD", "TM2", "TM3", "TM221", "TM241", "TM251", "BMXP34", "BMEP58", "M340", "M580"):
		return "Programmable Logic Controller", "Modicon", "plc-controllers", "catalog:schneider-plc"
	case hasAnyPrefix(compact, "HMIG", "HMIS", "HMISTO", "XBT"):
		return "Operator Panel / HMI", "Magelis / Harmony HMI", "operator-panels-hmi", "catalog:schneider-hmi"
	case hasAnyPrefix(compact, "LC1", "LC2", "LP1", "LP2", "CAD"):
		return "Contactor", "TeSys", "contactors", "catalog:schneider-contactor"
	case hasAnyPrefix(compact, "GV2", "GV3", "GV7", "NSX", "NS100", "C60", "IC60", "A9F", "EZD"):
		return "Circuit Breaker", "TeSys / Compact / Acti9", "circuit-breakers", "catalog:schneider-breaker"
	case hasAnyPrefix(compact, "XB4", "XB5", "ZB2", "ZB4", "ZB5", "ZBE", "ZR2", "XD2", "XAC"):
		return "Pushbutton / Switch", "Harmony", "pushbuttons-switches", "catalog:schneider-harmony"
	case hasAnyPrefix(compact, "XS", "XT", "XU", "XCK", "XCM", "XML"):
		return "Sensor", "Telemecanique Sensors", "sensors", "catalog:schneider-sensor"
	case hasAnyPrefix(compact, "RXM", "RSB", "RE17", "RM17", "LRD", "LR2", "LR9", "XPS"):
		return "Relay", "Zelio / TeSys", "relays", "catalog:schneider-relay"
	}
	return "", "", "", ""
}

func decodeSICKCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "WTB", "WTE", "WLG", "WL", "WT", "WSE", "WS", "WE", "G6", "G10", "GTB", "GL6", "GSE6", "KT", "KTX"):
		return "Photoelectric Sensor", "SICK Photoelectric", "photoelectric-sensors", "catalog:sick-photoelectric"
	case hasAnyPrefix(compact, "IME", "IMF", "IQ", "IM", "IH", "MM"):
		return "Proximity Sensor", "SICK Inductive", "proximity-sensors", "catalog:sick-proximity"
	case hasAnyPrefix(compact, "DFS", "AFM", "AFS", "ATM", "DBS", "DKV", "DRS", "SRS", "SRM", "ARS", "DGS", "AHS", "AHM"):
		return "Encoder / Feedback", "SICK Encoders", "encoders-feedback", "catalog:sick-encoder"
	case hasAnyPrefix(compact, "C4000", "C40S", "C40E", "M4000", "DE3", "DEC", "C2000", "C400"):
		return "Safety Light Curtain", "SICK deTec / C4000", "safety-light-curtains", "catalog:sick-light-curtain"
	case hasAnyPrefix(compact, "S300", "S30A", "LMS", "MICS", "NANS", "TIM"):
		return "Safety Laser Scanner", "SICK Safety / LiDAR", "safety-laser-scanners", "catalog:sick-scanner"
	case hasAnyPrefix(compact, "CLV", "ICR", "LECTOR"):
		return "Barcode Scanner", "SICK Auto Ident", "barcode-scanners", "catalog:sick-barcode"
	case hasAnyPrefix(compact, "DT", "DX", "OD", "UM", "UC", "DS"):
		return "Distance Sensor", "SICK Distance", "distance-sensors", "catalog:sick-distance"
	case hasAnyPrefix(compact, "DOL", "DSL", "YF", "YM", "STL"):
		return "Cable / Connector", "SICK Connectivity", "cables-connectors", "catalog:sick-cable"
	case hasAnyPrefix(compact, "UE4", "RLY"):
		return "Safety Relay", "SICK Flexi / ReLy", "safety-relays", "catalog:sick-safety-relay"
	}
	return "", "", "", ""
}

func decodeFANUCCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case strings.HasPrefix(code, "A06B-0") || strings.HasPrefix(compact, "A06B0"):
		return "Servo Motor", "FANUC Alpha / Beta Motor", "servo-motors", "catalog:fanuc-motor"
	case strings.HasPrefix(code, "A06B-6") || strings.HasPrefix(compact, "A06B6"):
		return "Servo Amplifier / Drive", "FANUC Alpha / Beta Drive", "servo-amplifiers-drives", "catalog:fanuc-drive"
	case strings.HasPrefix(code, "A16B-") || strings.HasPrefix(code, "A20B-") || strings.HasPrefix(compact, "A16B") || strings.HasPrefix(compact, "A20B"):
		return "PCB / Control Board", "FANUC CNC Board", "pcb-control-boards", "catalog:fanuc-pcb"
	case strings.HasPrefix(code, "A02B-") || strings.HasPrefix(compact, "A02B"):
		return "CNC Control Unit", "FANUC CNC", "cnc-control-units", "catalog:fanuc-cnc"
	case strings.HasPrefix(code, "A03B-") || strings.HasPrefix(compact, "A03B"):
		return "I/O Module", "FANUC I/O Model A/B", "io-modules", "catalog:fanuc-io"
	case strings.HasPrefix(code, "A05B-") || strings.HasPrefix(compact, "A05B"):
		return "Teach Pendant", "FANUC Robotics", "teach-pendants", "catalog:fanuc-robot"
	case strings.HasPrefix(code, "A90L-") || strings.HasPrefix(compact, "A90L"):
		return "Cooling Fan", "FANUC Cooling", "cooling-fans", "catalog:fanuc-fan"
	case strings.HasPrefix(code, "A66L-") || strings.HasPrefix(compact, "A66L"):
		return "Cable / Connector", "FANUC Cable", "cables-connectors", "catalog:fanuc-cable"
	case strings.HasPrefix(code, "A98L-") || strings.HasPrefix(compact, "A98L"):
		return "Pushbutton / Switch", "FANUC Keypad / Battery", "pushbuttons-switches", "catalog:fanuc-keypad"
	}
	return "", "", "", ""
}

func decodeBoschRexrothCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "HCS", "HMD", "HMS", "HMV", "DKC", "DDS", "DKS", "TDM", "TVM", "KDA", "RAC", "R911"):
		return "Servo Amplifier / Drive", "IndraDrive / Rexroth", "servo-amplifiers-drives", "catalog:rexroth-drive"
	case hasAnyPrefix(compact, "MSK", "MSM", "MDD", "MKD", "MAC", "MAD", "MHD", "2AD"):
		return "Servo Motor", "IndraDyn / Rexroth", "servo-motors", "catalog:rexroth-motor"
	case hasAnyPrefix(compact, "4WE", "4WRE", "4WRZ", "DBW", "ZDB", "Z2FS", "A10V", "R900", "R901", "R902", "VT"):
		return "Hydraulic Valve", "Rexroth Hydraulics", "hydraulic-valves", "catalog:rexroth-hydraulic"
	case hasAnyPrefix(compact, "CLM", "PPC", "VCP", "VEP", "BTV", "VPP", "CMP"):
		return "Operator Panel / HMI", "IndraControl", "operator-panels-hmi", "catalog:rexroth-hmi"
	}
	return "", "", "", ""
}

func decodeHoneywellCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "5119", "5120", "5130", "5140", "CC", "TC", "TK", "FC", "MC", "MU"):
		return "I/O Module", "Experion / TDC3000", "io-modules", "catalog:honeywell-dcs"
	case hasAnyPrefix(compact, "STG", "STD", "STR", "STT", "ST3000"):
		return "Sensor", "SmartLine Transmitter", "sensors", "catalog:honeywell-transmitter"
	case hasAnyPrefix(compact, "DC10", "DC20", "DC30", "UDC"):
		return "Temperature Controller", "UDC", "temperature-controllers", "catalog:honeywell-temp"
	case hasAnyPrefix(compact, "RM78", "R78", "S86"):
		return "Control Board", "Burner Control", "pcb-control-boards", "catalog:honeywell-burner"
	case hasAnyPrefix(compact, "BZ", "LS", "GL", "SZL", "914CE", "BZE", "BZV", "DT", "YZ", "V7"):
		return "Pushbutton / Switch", "MICRO SWITCH", "pushbuttons-switches", "catalog:honeywell-switch"
	}
	return "", "", "", ""
}

func decodeABBCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "ACS", "ACH", "ACQ", "DCS5", "DCS8"):
		return "Variable Frequency Drive", "ABB Drives", "variable-frequency-drives", "catalog:abb-vfd"
	case hasAnyPrefix(compact, "3HAC", "3HNA", "3HNE", "3HNM", "DSQC"):
		return "Control Board", "ABB Robotics", "pcb-control-boards", "catalog:abb-robot"
	case hasAnyPrefix(compact, "3BSE", "3BHB", "3BHE", "3BHL", "3ASC", "3ADT", "PM8", "CI8", "AI8", "AO8", "DI8", "DO8"):
		return "I/O Module", "AC 800M / Advant", "io-modules", "catalog:abb-dcs"
	case hasAnyPrefix(compact, "1SFA", "AF0", "AF1", "AF2", "AF3", "AF4", "A9", "A12", "A16", "A26"):
		return "Contactor", "ABB AF / A Series", "contactors", "catalog:abb-contactor"
	case hasAnyPrefix(compact, "1SAM", "XT", "TMAX", "S20", "MS1"):
		return "Circuit Breaker", "ABB Tmax / System pro M", "circuit-breakers", "catalog:abb-breaker"
	case hasAnyPrefix(compact, "1SVR", "CP", "SD"):
		return "Power Supply Unit", "ABB CP Series", "power-supplies", "catalog:abb-power"
	}
	return "", "", "", ""
}

func decodeGECode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "IC693CPU", "IC694CPU", "IC695CPU", "IC697CPU", "IC698CPE", "IC200CPU"):
		return "Programmable Logic Controller", "Series 90 / RX3i", "plc-controllers", "catalog:ge-plc"
	case hasAnyPrefix(compact, "IC693PWR", "IC694PWR", "IC695PSA", "IC695PSD", "IC200PWR"):
		return "Power Supply Unit", "Series 90 / RX3i", "power-supplies", "catalog:ge-power"
	case hasAnyPrefix(compact, "IC693", "IC694", "IC695", "IC697", "IC698", "IC200"):
		return "I/O Module", "Series 90 / RX3i / VersaMax", "io-modules", "catalog:ge-io"
	case hasAnyPrefix(compact, "DS200", "IS200", "IS215", "IS220", "IS420"):
		return "PCB / Control Board", "Mark V / Mark VI / Mark VIe", "pcb-control-boards", "catalog:ge-mark"
	}
	return "", "", "", ""
}

func decodeFestoCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "DSBC", "DSNU", "ADVU", "ADN", "DNC", "DGC", "DGSL", "DSBF", "ESNU"):
		return "Pneumatic Cylinder", "Festo Actuators", "pneumatic-cylinders", "catalog:festo-cylinder"
	case hasAnyPrefix(compact, "VUVG", "VUVS", "CPE", "MFH", "JMFH", "MHE", "VSVA", "CPX", "MPA", "VL", "MVH"):
		return "Solenoid Valve", "Festo Valves", "solenoid-valves", "catalog:festo-valve"
	case hasAnyPrefix(compact, "SME", "SMT", "SDE", "SPAN", "SFAB", "SOE"):
		return "Sensor", "Festo Sensors", "sensors", "catalog:festo-sensor"
	case hasAnyPrefix(compact, "MS4", "MS6", "LFR", "HE", "LR", "FRM"):
		return "Solenoid Valve", "Festo Air Preparation", "solenoid-valves", "catalog:festo-air"
	}
	return "", "", "", ""
}

func decodeBalluffCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "BES"):
		return "Proximity Sensor", "Balluff BES", "proximity-sensors", "catalog:balluff-bes"
	case hasAnyPrefix(compact, "BOS", "BOD"):
		return "Photoelectric Sensor", "Balluff BOS", "photoelectric-sensors", "catalog:balluff-bos"
	case hasAnyPrefix(compact, "BCS"):
		return "Proximity Sensor", "Balluff BCS Capacitive", "proximity-sensors", "catalog:balluff-bcs"
	case hasAnyPrefix(compact, "BTL"):
		return "Encoder / Feedback", "Balluff Micropulse BTL", "encoders-feedback", "catalog:balluff-btl"
	case hasAnyPrefix(compact, "BNI"):
		return "I/O Module", "Balluff BNI Fieldbus", "io-modules", "catalog:balluff-bni"
	case hasAnyPrefix(compact, "BCC"):
		return "Cable / Connector", "Balluff Connectivity", "cables-connectors", "catalog:balluff-bcc"
	case hasAnyPrefix(compact, "BNS", "BGL", "BIS"):
		return "Sensor", "Balluff", "sensors", "catalog:balluff-sensor"
	}
	return "", "", "", ""
}

func decodePhoenixContactCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "QUINT", "TRIO", "UNO", "STEP", "MINI"):
		return "Power Supply Unit", "QUINT / TRIO / UNO", "power-supplies", "catalog:phoenix-psu"
	case hasAnyPrefix(compact, "PLCRSC", "PLCBSC", "RIF", "RELMR"):
		return "Relay", "PLC-INTERFACE", "relays", "catalog:phoenix-relay"
	case hasAnyPrefix(compact, "PSR"):
		return "Safety Relay", "PSR Safety", "safety-relays", "catalog:phoenix-psr"
	case hasAnyPrefix(compact, "FLSWITCH", "FLMGUARD", "FLWLAN"):
		return "Industrial Ethernet Switch", "FL SWITCH", "industrial-networking", "catalog:phoenix-switch"
	case hasAnyPrefix(compact, "IBIL", "AXLF", "ILC"):
		return "I/O Module", "Inline / Axioline", "io-modules", "catalog:phoenix-io"
	case hasAnyPrefix(compact, "SAC", "FOC", "VS"):
		return "Cable / Connector", "Phoenix Connectivity", "cables-connectors", "catalog:phoenix-cable"
	case hasAnyPrefix(compact, "UK", "UT", "PT", "ST"):
		return "Terminal Block", "CLIPLINE", "terminal-blocks", "catalog:phoenix-terminal"
	}
	return "", "", "", ""
}

func decodeDanfossCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "VLT", "FC") || hasAnyPrefix(compact, "131", "134", "132"):
		return "Variable Frequency Drive", "VLT AutomationDrive", "variable-frequency-drives", "catalog:danfoss-vlt"
	case hasAnyPrefix(compact, "MCD", "MCI"):
		return "Soft Starter", "VLT Soft Starter", "soft-starters", "catalog:danfoss-mcd"
	case hasAnyPrefix(compact, "LCP"):
		return "Operator Panel / HMI", "VLT LCP", "operator-panels-hmi", "catalog:danfoss-lcp"
	case hasAnyPrefix(compact, "130B", "175Z", "176F", "MCB", "MCO"):
		return "PCB / Control Board", "VLT Option Card", "pcb-control-boards", "catalog:danfoss-board"
	case hasAnyPrefix(compact, "MBT", "MBS", "AKS"):
		return "Sensor", "Danfoss Industrial Control", "sensors", "catalog:danfoss-sensor"
	}
	return "", "", "", ""
}

func decodeKeyenceCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "FS", "FU", "LV", "LR", "PZ", "PR", "PS", "PX", "GT", "GL", "IL", "IV", "LK", "LJ", "LS", "FD", "AP"):
		return "Sensor", "KEYENCE Sensors", "sensors", "catalog:keyence-sensor"
	case hasAnyPrefix(compact, "CV", "XG", "VK", "SR"):
		return "Barcode Scanner", "KEYENCE Vision / Code Reader", "barcode-scanners", "catalog:keyence-vision"
	case hasAnyPrefix(compact, "KV"):
		return "Programmable Logic Controller", "KV Series", "plc-controllers", "catalog:keyence-plc"
	case hasAnyPrefix(compact, "VT"):
		return "Operator Panel / HMI", "VT Series", "operator-panels-hmi", "catalog:keyence-hmi"
	case hasAnyPrefix(compact, "SL"):
		return "Safety Light Curtain", "SL Series", "safety-light-curtains", "catalog:keyence-safety"
	}
	return "", "", "", ""
}

func decodeTurckCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "BI", "NI", "BC"):
		return "Proximity Sensor", "Turck uprox", "proximity-sensors", "catalog:turck-prox"
	case hasAnyPrefix(compact, "BL20", "BL67", "TBEN", "FEN20", "SDP"):
		return "I/O Module", "Turck Fieldbus I/O", "io-modules", "catalog:turck-io"
	case hasAnyPrefix(compact, "RKC", "WKC", "RSC", "RKM", "PKG", "RK"):
		return "Cable / Connector", "Turck Connectivity", "cables-connectors", "catalog:turck-cable"
	case hasAnyPrefix(compact, "IM", "MK"):
		return "Safety Relay", "Turck Interface", "safety-relays", "catalog:turck-interface"
	}
	return "", "", "", ""
}

func decodeParkerVickersCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "D1VW", "D3W", "D1FP", "D3FP", "D41", "DG4V", "KDG4V", "DG5V", "SV", "PRPM", "PV"):
		return "Hydraulic Valve", "Parker / Vickers Hydraulics", "hydraulic-valves", "catalog:parker-valve"
	case hasAnyPrefix(compact, "AC690", "AC890", "AC10", "AC30", "650", "590"):
		return "Variable Frequency Drive", "Parker AC Drives", "variable-frequency-drives", "catalog:parker-drive"
	case hasAnyPrefix(compact, "SMH", "SMB", "NX", "MPP"):
		return "Servo Motor", "Parker Servo", "servo-motors", "catalog:parker-motor"
	}
	return "", "", "", ""
}

func decodeBentlyNevadaCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "3500", "3300", "1900", "2300"):
		return "Condition Monitoring Module", "3500 / 3300 System", "condition-monitoring-modules", "catalog:bently-monitor"
	case hasAnyPrefix(compact, "3301", "3307", "3309", "3308", "21000", "16710"):
		return "Proximity Sensor", "3300 XL Proximity Probe", "proximity-sensors", "catalog:bently-probe"
	}
	return "", "", "", ""
}

func decodeEatonCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "XTCE", "DIL", "C25", "CN15", "AN16"):
		return "Contactor", "XT / DIL", "contactors", "catalog:eaton-contactor"
	case hasAnyPrefix(compact, "NZM", "FAZ", "PKZM", "FD", "JD", "KD", "LD", "EHD", "BAB", "CH", "BR", "GHC"):
		return "Circuit Breaker", "NZM / FAZ / Series C", "circuit-breakers", "catalog:eaton-breaker"
	case hasAnyPrefix(compact, "SVX", "SPX", "DG1", "DM1", "DC1", "DA1"):
		return "Variable Frequency Drive", "PowerXL", "variable-frequency-drives", "catalog:eaton-vfd"
	case hasAnyPrefix(compact, "M22", "E57", "10250T"):
		return "Pushbutton / Switch", "RMQ-Titan M22", "pushbuttons-switches", "catalog:eaton-switch"
	case hasAnyPrefix(compact, "EASY", "XC", "XV"):
		return "Programmable Logic Controller", "easyE4 / XC", "plc-controllers", "catalog:eaton-plc"
	}
	return "", "", "", ""
}

func decodeMitsubishiCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	inf := inferMitsubishiCategoryInference(code)
	if IsConfirmedProductCategory(inf, code) {
		return inf.PartType, inf.ModelFamily, inf.CategorySlug, "catalog:" + inf.MatchRule
	}
	switch {
	case hasAnyPrefix(compact, "QX", "QY", "QH", "QD", "QJ", "R6", "RX", "RY"):
		return "I/O Module", "MELSEC-Q / iQ-R", "io-modules", "catalog:mitsubishi-io"
	case hasAnyPrefix(compact, "Q61P", "Q62P", "Q63P", "Q64P", "R61P", "R62P"):
		return "Power Supply Unit", "MELSEC-Q / iQ-R", "power-supplies", "catalog:mitsubishi-psu"
	case hasAnyPrefix(compact, "MRJ5", "MRJE", "MRJN"):
		return "Servo Amplifier / Drive", "MELSERVO", "servo-amplifiers-drives", "catalog:mitsubishi-servo"
	case hasAnyPrefix(compact, "GT1", "GT2"):
		return "Operator Panel / HMI", "GOT2000", "operator-panels-hmi", "catalog:mitsubishi-got"
	}
	return "", "", "", ""
}

func decodeYaskawaCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	inf := inferYaskawaCategoryInference(code)
	if IsConfirmedProductCategory(inf, code) {
		return inf.PartType, inf.ModelFamily, inf.CategorySlug, "catalog:" + inf.MatchRule
	}
	switch {
	case hasAnyPrefix(compact, "GA700", "GA800", "GA500", "V1000", "A1000", "J1000", "E1000", "HV600", "FP605"):
		return "Variable Frequency Drive", "Yaskawa AC Drive", "variable-frequency-drives", "catalog:yaskawa-vfd"
	case hasAnyPrefix(compact, "SGDM", "SGDA", "SGD7S", "SGD7W", "SGDS"):
		return "Servo Amplifier / Drive", "Sigma-5 / Sigma-7", "servo-amplifiers-drives", "catalog:yaskawa-servo"
	}
	return "", "", "", ""
}

func decodeOmronCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	inf := inferOmronCategoryInference(code)
	if IsConfirmedProductCategory(inf, code) {
		return inf.PartType, inf.ModelFamily, inf.CategorySlug, "catalog:" + inf.MatchRule
	}
	switch {
	case hasAnyPrefix(compact, "S8FS", "S8VK", "S8VS", "S8JX"):
		return "Power Supply Unit", "S8VK / S8FS", "power-supplies", "catalog:omron-psu"
	case hasAnyPrefix(compact, "G2R", "MY2", "MY4", "LY2", "LY4", "G3NA", "G3PE"):
		return "Relay", "Omron Relays", "relays", "catalog:omron-relay"
	case hasAnyPrefix(compact, "NXID", "NXOD", "NXAD", "NXDA"):
		return "I/O Module", "Sysmac NX", "io-modules", "catalog:omron-nx-io"
	}
	return "", "", "", ""
}

func decodeLenzeCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	inf := inferLenzeCategoryInference(code)
	if IsConfirmedProductCategory(inf, code) {
		return inf.PartType, inf.ModelFamily, inf.CategorySlug, "catalog:" + inf.MatchRule
	}
	switch {
	case hasAnyPrefix(compact, "E94", "E84", "I51", "I55", "E82EV"):
		return "Variable Frequency Drive", "Lenze i500 / 8400 / 9400", "variable-frequency-drives", "catalog:lenze-vfd"
	}
	return "", "", "", ""
}

func decodeLeuzeCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "PRK", "HT", "HRT", "RK", "LS", "LE", "IT"):
		return "Photoelectric Sensor", "Leuze", "photoelectric-sensors", "catalog:leuze-photo"
	case hasAnyPrefix(compact, "MLC", "SLD"):
		return "Safety Light Curtain", "Leuze MLC", "safety-light-curtains", "catalog:leuze-safety"
	case hasAnyPrefix(compact, "BCL", "DCR"):
		return "Barcode Scanner", "Leuze BCL", "barcode-scanners", "catalog:leuze-barcode"
	case hasAnyPrefix(compact, "ODS", "AMS", "BPS"):
		return "Distance Sensor", "Leuze", "distance-sensors", "catalog:leuze-distance"
	case hasAnyPrefix(compact, "KDS", "KD"):
		return "Cable / Connector", "Leuze", "cables-connectors", "catalog:leuze-cable"
	}
	return "", "", "", ""
}

func decodeIFMCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "IG", "II", "IE", "IF", "IM", "IN", "IGS", "IGT"):
		return "Proximity Sensor", "ifm efector", "proximity-sensors", "catalog:ifm-prox"
	case hasAnyPrefix(compact, "OG", "OI", "OJ", "OL", "O1D", "O5", "O6"):
		return "Photoelectric Sensor", "ifm optical", "photoelectric-sensors", "catalog:ifm-photo"
	case hasAnyPrefix(compact, "PT", "PN", "PK", "PI", "SI", "SA", "TN", "TR", "TA", "LK", "LR", "SM", "SB"):
		return "Sensor", "ifm Process Sensors", "sensors", "catalog:ifm-process"
	case hasAnyPrefix(compact, "AL1", "CR", "EVC", "EVF", "EVT"):
		if hasAnyPrefix(compact, "AL1") {
			return "I/O Module", "ifm IO-Link Master", "io-modules", "catalog:ifm-iolink"
		}
		return "Cable / Connector", "ifm ecolink", "cables-connectors", "catalog:ifm-cable"
	}
	return "", "", "", ""
}

func decodePepperlFuchsCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "NBB", "NBN", "NCB", "NCN", "NJ", "NJO", "CJ"):
		return "Proximity Sensor", "Pepperl+Fuchs", "proximity-sensors", "catalog:pf-prox"
	case hasAnyPrefix(compact, "OBT", "OBE", "OBR", "ML100", "GLV", "RL", "RLK"):
		return "Photoelectric Sensor", "Pepperl+Fuchs", "photoelectric-sensors", "catalog:pf-photo"
	case hasAnyPrefix(compact, "KFD", "KCD", "HiC", "HiD"):
		return "Safety Relay", "K-System / H-System", "safety-relays", "catalog:pf-barrier"
	case hasAnyPrefix(compact, "V1", "V15", "V3"):
		return "Cable / Connector", "Pepperl+Fuchs", "cables-connectors", "catalog:pf-cable"
	case hasAnyPrefix(compact, "RHI", "THI", "PVM", "AVM"):
		return "Encoder / Feedback", "Pepperl+Fuchs", "encoders-feedback", "catalog:pf-encoder"
	}
	return "", "", "", ""
}

func decodeBeckhoffCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "EL", "KL", "EP", "EK", "BK", "BX"):
		return "I/O Module", "EtherCAT / Bus Terminal", "io-modules", "catalog:beckhoff-io"
	case hasAnyPrefix(compact, "CX", "C6"):
		return "Programmable Logic Controller", "Beckhoff TwinCAT IPC", "plc-controllers", "catalog:beckhoff-plc"
	case hasAnyPrefix(compact, "AX5", "AX8"):
		return "Servo Amplifier / Drive", "Beckhoff AX5000/AX8000", "servo-amplifiers-drives", "catalog:beckhoff-drive"
	case hasAnyPrefix(compact, "AM8", "AM3"):
		return "Servo Motor", "Beckhoff AM8000", "servo-motors", "catalog:beckhoff-motor"
	case hasAnyPrefix(compact, "CP"):
		return "Operator Panel / HMI", "Beckhoff Control Panel", "operator-panels-hmi", "catalog:beckhoff-hmi"
	}
	return "", "", "", ""
}

func decodeBRCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "X20DI", "X20DO", "X20AI", "X20AO", "X20AT", "X20BM", "X20TB", "X20BC", "X67"):
		return "I/O Module", "B&R X20 / X67", "io-modules", "catalog:br-io"
	case hasAnyPrefix(compact, "X20PS"):
		return "Power Supply Unit", "B&R X20", "power-supplies", "catalog:br-psu"
	case hasAnyPrefix(compact, "X20CP", "4PP", "5PC", "5AP"):
		return "Programmable Logic Controller", "B&R Automation", "plc-controllers", "catalog:br-plc"
	case hasAnyPrefix(compact, "8AC", "8V1", "8LVA", "80MP", "8EI", "8BVI"):
		return "Servo Amplifier / Drive", "ACOPOS", "servo-amplifiers-drives", "catalog:br-acopos"
	case hasAnyPrefix(compact, "8LS", "8JS"):
		return "Servo Motor", "B&R 8LS", "servo-motors", "catalog:br-motor"
	}
	return "", "", "", ""
}

func decodePilzCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "PNOZ", "774", "777", "750", "751", "773"):
		return "Safety Relay", "PNOZ", "safety-relays", "catalog:pilz-pnoz"
	case hasAnyPrefix(compact, "PSS"):
		return "Programmable Logic Controller", "PSS 4000 / PSSuniversal", "plc-controllers", "catalog:pilz-pss"
	case hasAnyPrefix(compact, "PSEN"):
		return "Sensor", "PSEN Safety Sensor", "sensors", "catalog:pilz-psen"
	}
	return "", "", "", ""
}

func decodeYokogawaCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "AADV", "AAI", "AAO", "ADV", "AAR", "AAT", "CP4", "EC4", "PW4", "NF", "NFAI", "NFD"):
		return "I/O Module", "CENTUM VP / ProSafe-RS", "io-modules", "catalog:yokogawa-dcs"
	case hasAnyPrefix(compact, "EJA", "EJX", "DY", "AXF"):
		return "Sensor", "DPharp / Rotamass", "sensors", "catalog:yokogawa-transmitter"
	case hasAnyPrefix(compact, "UT3", "UT5", "UT7"):
		return "Temperature Controller", "UTAdvanced", "temperature-controllers", "catalog:yokogawa-temp"
	}
	return "", "", "", ""
}

func decodeFujiCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "FRN"):
		return "Variable Frequency Drive", "FRENIC", "variable-frequency-drives", "catalog:fuji-frenic"
	case hasAnyPrefix(compact, "RYB", "RYS", "RYT", "RYC"):
		return "Servo Amplifier / Drive", "ALPHA5 / ALPHA7", "servo-amplifiers-drives", "catalog:fuji-servo"
	case hasAnyPrefix(compact, "SC", "SW"):
		return "Contactor", "Fuji SC Series", "contactors", "catalog:fuji-contactor"
	case hasAnyPrefix(compact, "EA", "EW", "BW"):
		return "Circuit Breaker", "Fuji Breakers", "circuit-breakers", "catalog:fuji-breaker"
	}
	return "", "", "", ""
}

func decodeHeidenhainCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	inf := inferHeidenhainCategoryInference(code)
	if IsConfirmedProductCategory(inf, code) {
		return inf.PartType, inf.ModelFamily, inf.CategorySlug, "catalog:" + inf.MatchRule
	}
	return "", "", "", ""
}

func decodeKollmorgenCode(code, compact string, specs map[string]string) (partType, series, slug, rule string) {
	switch {
	case hasAnyPrefix(compact, "AKD", "S300", "S700", "SERVOSTAR"):
		return "Servo Amplifier / Drive", "AKD / SERVOSTAR", "servo-amplifiers-drives", "catalog:kollmorgen-drive"
	case hasAnyPrefix(compact, "AKM", "B", "M", "KBM"):
		if hasAnyPrefix(compact, "AKM", "KBM") {
			return "Servo Motor", "AKM Series", "servo-motors", "catalog:kollmorgen-motor"
		}
	}
	return "", "", "", ""
}
