package services

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode"

	"fanuc-backend/models"
)

type DescriptionParameter struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

func descriptionParameterKey(value string) string {
	key := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, value)
	switch key {
	case "productfamilyseries", "productseries", "familyseries":
		return "series"
	}
	return key
}

// IsFixedProductDescriptionField keeps administrative identity and commerce
// fields in their existing storefront panels instead of repeating them in copy.
func IsFixedProductDescriptionField(name string) bool {
	switch descriptionParameterKey(name) {
	case "productweight", "shippingweightkg", "netweightkg", "grossweightkg", "upc", "ean", "gtin", "characteristic", "vendor", "tags", "collection", "collections", "productid", "variants", "options", "source", "sourceurl", "url", "handle", "title", "id", "image", "images", "createdat", "updatedat", "manufacturerpartnumber", "manufacturerpartno", "manufacturermodel", "sku", "brand", "brandname", "manufacturer", "manufacturername", "model", "modelnumber", "modelpartnumber", "partnumber", "mpn", "ordernumber", "productname", "name", "weight", "weightkg", "netweight", "grossweight", "shippingweight", "dimensions", "condition", "conditiontype", "warranty", "warrantyperiod", "leadtime", "price", "stock", "stockquantity", "availability", "minimumorderquantity", "moq", "origin", "origincountry", "countryoforigin", "packaging", "packaginginfo", "certifications", "category", "componenttype", "producttype", "itemtypename", "品牌", "制造商", "型号", "零件号", "订货号", "重量", "重量kg", "尺寸", "成色", "保修", "交期", "库存":
		return true
	}
	return false
}

// ProductDescriptionParameters accepts saved catalogue facts only. It never
// derives electrical ratings or compatibility from a model identifier.
func ProductDescriptionParameters(product models.Product) []DescriptionParameter {
	parameters := make([]DescriptionParameter, 0)
	seen := map[string]bool{}
	add := func(name string, raw any) {
		name = strings.TrimSpace(name)
		if IsFixedProductDescriptionField(name) {
			return
		}
		var value string
		switch typed := raw.(type) {
		case string:
			value = typed
		case float64:
			value = fmt.Sprint(typed)
		case bool:
			value = fmt.Sprint(typed)
		default:
			return
		}
		value = strings.TrimSpace(value)
		key := descriptionParameterKey(name)
		if key == "" || value == "" || strings.Contains(value, "\ufffd") || strings.Contains(value, "?") || seen[key] {
			return
		}
		switch strings.ToLower(value) {
		case "unknown", "n/a", "null", "not specified", "-":
			return
		}
		seen[key] = true
		name = strings.Join(strings.Fields(strings.ReplaceAll(name, "_", " ")), " ")
		parameters = append(parameters, DescriptionParameter{Name: name, Value: value})
	}
	var specs map[string]any
	if json.Unmarshal([]byte(product.TechnicalSpecs), &specs) == nil {
		keys := make([]string, 0, len(specs))
		for key := range specs {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			add(key, specs[key])
		}
	}
	for _, attribute := range product.Attributes {
		add(attribute.AttributeName, attribute.AttributeValue)
	}
	return parameters
}

// BasicProductDescription avoids model-memory claims when the saved record
// contains no usable technical parameters.
func BasicProductDescription(product models.Product) string {
	model := strings.TrimSpace(product.Model)
	if model == "" {
		model = strings.TrimSpace(product.PartNumber)
	}
	if model == "" {
		model = strings.TrimSpace(product.SKU)
	}
	identity := strings.TrimSpace(product.Brand + " " + model)
	return "## Product overview\n\n" + identity + ".\n\nConfirm the required electrical ratings, interfaces and installation requirements against the manufacturer's documentation before ordering."
}

var descriptionListField = regexp.MustCompile(`^\s*(?:[-*+]\s+|\d+[.)]\s+)?\**([^:：|]+?)\**\s*[:：]\s*`)

// BuildAIProductDescription owns the factual table. Provider-written tables
// are replaced by saved facts so generated numbers cannot silently become specs.
func BuildAIProductDescription(description string, product models.Product) string {
	return buildAIProductDescription(description, product, false)
}

// BuildAutomaticProductDescription retains grounded narrative for missing-spec products.
func BuildAutomaticProductDescription(description string, product models.Product) string {
	return buildAIProductDescription(description, product, true)
}

func buildAIProductDescription(description string, product models.Product, automatic bool) string {
	lines := strings.Split(strings.ReplaceAll(strings.TrimSpace(description), "\r\n", "\n"), "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "|") {
			continue
		}
		heading := strings.ToLower(strings.TrimSpace(strings.TrimLeft(trimmed, "#")))
		if heading == "technical parameters" || heading == "technical specifications" || heading == "specifications" || heading == "key details" {
			continue
		}
		if match := descriptionListField.FindStringSubmatch(trimmed); len(match) > 1 && IsFixedProductDescriptionField(match[1]) {
			continue
		}
		kept = append(kept, line)
	}
	text := strings.TrimSpace(strings.Join(kept, "\n"))
	parameters := ProductDescriptionParameters(product)
	if len(parameters) == 0 {
		if automatic {
			return text
		}
		return BasicProductDescription(product)
	}
	var table strings.Builder
	table.WriteString("\n\n## Technical parameters\n\n| Parameter | Value |\n| --- | --- |\n")
	escape := func(value string) string {
		value = strings.ReplaceAll(value, "|", "\\|")
		return strings.Join(strings.Fields(value), " ")
	}
	for _, parameter := range parameters {
		fmt.Fprintf(&table, "| %s | %s |\n", escape(parameter.Name), escape(parameter.Value))
	}
	return text + strings.TrimRight(table.String(), "\n")
}

// EvaluateProductDescriptionReadiness audits published copy independently of SEO.
func EvaluateProductDescriptionReadiness(product models.Product) []ListingQualityIssue {
	issues := []ListingQualityIssue{}
	if code, detail := EvaluateProductContentQuality(product); code != "" {
		issues = append(issues, ListingQualityIssue{Code: code, Detail: detail})
	}
	parameters := ProductDescriptionParameters(product)
	if len(parameters) == 0 {
		return append(issues, ListingQualityIssue{Code: "description_parameters_missing", Detail: "缺少已核实技术参数，需要先研究并保存参数"})
	}
	if !strings.Contains(product.Description, "## ") {
		issues = append(issues, ListingQualityIssue{Code: "description_markdown_missing", Detail: "描述缺少 Markdown 标题结构"})
	}
	allowedRows := map[string]bool{}
	for _, parameter := range parameters {
		allowedRows[descriptionParameterKey(parameter.Name)] = true
	}
	rows := map[string]bool{}
	for _, line := range strings.Split(product.Description, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "|") {
			rows[strings.Join(strings.Fields(line), " ")] = true
			cells := strings.Split(strings.TrimSpace(line), "|")
			if len(cells) > 2 {
				key := descriptionParameterKey(cells[1])
				if key != "parameter" && key != "" && !allowedRows[key] && !IsFixedProductDescriptionField(cells[1]) {
					issues = append(issues, ListingQualityIssue{Code: "description_parameters_unverified", Detail: "描述参数表包含未核实或损坏的参数：" + strings.TrimSpace(cells[1])})
				}
			}
			if len(cells) > 2 && IsFixedProductDescriptionField(cells[1]) {
				issues = append(issues, ListingQualityIssue{Code: "description_fixed_fields_repeated", Detail: "描述参数表重复了后台固定字段"})
			}
		}
	}
	for _, parameter := range parameters {
		escape := func(value string) string {
			return strings.Join(strings.Fields(strings.ReplaceAll(value, "|", "\\|")), " ")
		}
		row := "| " + escape(parameter.Name) + " | " + escape(parameter.Value) + " |"
		if !rows[row] {
			issues = append(issues, ListingQualityIssue{Code: "description_parameters_incomplete", Detail: "描述参数表缺失或参数值过期：" + parameter.Name})
			break
		}
	}
	return issues
}

func listingDescriptionIdentity(product models.Product) string {
	for _, value := range []string{product.Model, product.PartNumber, product.SKU, product.Name} {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return "Product"
}
