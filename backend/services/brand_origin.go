package services

import "strings"

// BrandOriginCountry returns the authentic headquarters / primary manufacturing
// country for known industrial automation OEMs. Returns "" when unknown.
func BrandOriginCountry(brand string) string {
	key := NormalizeBrandKey(brand)
	if key == "" {
		return ""
	}
	if country, ok := brandOriginRegistry[key]; ok {
		return country
	}
	return ""
}

// ResolveProductOriginCountry computes the accurate country of origin for a
// product. If the stored origin is empty or still set to the legacy "China"
// default while the brand is a recognized non-Chinese OEM, it returns the
// brand's authentic country.
func ResolveProductOriginCountry(currentOrigin, brand string) string {
	current := strings.TrimSpace(currentOrigin)
	brandOrigin := BrandOriginCountry(brand)
	if brandOrigin == "" {
		return current
	}
	if current == "" || strings.EqualFold(current, "China") {
		return brandOrigin
	}
	return current
}

var brandOriginRegistry = map[string]string{
	// Japan
	"fanuc":          "Japan",
	"mitsubishi":     "Japan",
	"yaskawa":        "Japan",
	"omron":          "Japan",
	"keyence":        "Japan",
	"fujielectric":   "Japan",
	"panasonic":      "Japan",
	"tamagawa":       "Japan",
	"yokogawa":       "Japan",
	"toshiba":        "Japan",
	"hitachi":        "Japan",
	"proface":        "Japan",
	"smc":            "Japan",
	"orientalmotor":  "Japan",
	"ckd":            "Japan",
	"azbil":          "Japan",
	"nachi":          "Japan",
	"kawasaki":       "Japan",
	"thk":            "Japan",
	"nsk":            "Japan",
	"idec":           "Japan",
	"iai":            "Japan",
	"koganei":        "Japan",
	"nidec":          "Japan",
	"sharp":          "Japan",
	"nec":            "Japan",
	"sanyo":          "Japan",
	"sanyodenki":     "Japan",

	// Germany
	"siemens":        "Germany",
	"sick":           "Germany",
	"bosch-rexroth":  "Germany",
	"festo":          "Germany",
	"phoenixcontact": "Germany",
	"balluff":        "Germany",
	"turck":          "Germany",
	"lenze":          "Germany",
	"leuze":          "Germany",
	"ifm":            "Germany",
	"beckhoff":       "Germany",
	"pepperlfuchs":   "Germany",
	"pilz":           "Germany",
	"heidenhain":     "Germany",
	"seweurodrive":   "Germany",
	"wago":           "Germany",
	"weidmuller":     "Germany",
	"murrelektronik": "Germany",
	"kuka":           "Germany",
	"harting":        "Germany",
	"baumer":         "Switzerland",
	"schmersal":      "Germany",
	"wenglor":        "Germany",
	"euchner":        "Germany",
	"ebmpapst":       "Germany",
	"lapp":           "Germany",
	"rittal":         "Germany",
	"baumuller":      "Germany",
	"keb":            "Germany",

	// United States
	"allen-bradley":  "United States",
	"honeywell":      "United States",
	"generalelectric":"United States",
	"parkerhannifin": "United States",
	"bentlynevada":   "United States",
	"eaton":          "United States",
	"cutlerhammer":   "United States",
	"vickers":        "United States",
	"emerson":        "United States",
	"foxboro":        "United States",
	"kollmorgen":     "United States",
	"moog":           "United States",
	"woodward":       "United States",
	"triconex":       "United States",
	"prosoft":        "United States",
	"redlion":        "United States",
	"fluke":          "United States",
	"banner":         "United States",
	"baldor":         "United States",
	"reliance":       "United States",
	"squared":        "United States",
	"ashcroft":       "United States",
	"nationalinstruments": "United States",

	// France
	"schneider":      "France",
	"leroysomer":     "France",
	"crouzet":        "France",

	// Switzerland
	"abb":            "Switzerland",
	"endresshauser":  "Switzerland",
	"maxon":          "Switzerland",
	"contrinex":      "Switzerland",

	// Austria
	"br":             "Austria",

	// Denmark
	"danfoss":        "Denmark",

	// Finland
	"vacon":          "Finland",

	// United Kingdom
	"controltechniques": "United Kingdom",
	"eurotherm":         "United Kingdom",
	"renishaw":          "United Kingdom",
	"norgren":           "United Kingdom",

	// Italy
	"gefran":         "Italy",
	"lovato":         "Italy",
	"bonfiglioli":    "Italy",
	"datalogic":      "Italy",

	// Taiwan
	"delta":          "Taiwan",
	"advantech":      "Taiwan",
	"meanwell":       "Taiwan",
	"hiwin":          "Taiwan",

	// South Korea
	"lselectric":     "South Korea",
	"autonics":       "South Korea",
	"hyundai":        "South Korea",

	// China
	"huawei":         "China",
	"inovance":       "China",
	"kinco":          "China",
	"leadshine":      "China",
	"xinje":          "China",
	"invt":           "China",
	"veichi":         "China",
}
