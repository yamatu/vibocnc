package services

import (
	"strings"
	"testing"

	"fanuc-backend/models"
)

func TestAIProductDescriptionUsesSavedParameters(t *testing.T) {
	product := models.Product{
		TechnicalSpecs: `{"Brand":"SICK","Model / part number":"ZLM1-C1111A10","Weight (kg)":"1.25","Supply voltage":"24 V DC","Bad range":"? 500 ?","Missing":"N/A","Operating temperature":"-20 to 60 °C"}`,
		Attributes: []models.ProductAttribute{
			{AttributeName: "Supply_voltage", AttributeValue: "24 V DC"},
			{AttributeName: "Interface", AttributeValue: "PNP | switching"},
			{AttributeName: "零件号", AttributeValue: "ZLM1-C1111A10"},
		},
	}
	parameters := ProductDescriptionParameters(product)
	if len(parameters) != 3 {
		t.Fatalf("expected three unique technical parameters, got %#v", parameters)
	}
	input := "## Overview\n\nA verified sensor.\n\n- **Brand**: SICK\n- Weight (kg): 1.25\n\n## Technical parameters\n\n| Parameter | Value |\n| --- | --- |\n| Voltage | 999 V |"
	actual := BuildAIProductDescription(input, product)
	for _, unwanted := range []string{"999 V", "1.25", "**Brand**", "ZLM1-C1111A10", "? 500 ?"} {
		if strings.Contains(actual, unwanted) {
			t.Fatalf("unexpected duplicate or unsupported data %q in %s", unwanted, actual)
		}
	}
	for _, wanted := range []string{"## Overview", "| Supply voltage | 24 V DC |", "-20 to 60 °C", "PNP \\| switching"} {
		if !strings.Contains(actual, wanted) {
			t.Fatalf("missing %q in %s", wanted, actual)
		}
	}
	if twice := BuildAIProductDescription(actual, product); twice != actual {
		t.Fatalf("description is not idempotent: %s", twice)
	}
}

func TestAIProductDescriptionOmitsEmptyParameters(t *testing.T) {
	product := models.Product{TechnicalSpecs: `{"Brand":"SICK","Model":"ZLM1-C1111A10"}`}
	actual := BuildAIProductDescription("## Overview\n\nSensor.\n\n## Technical specifications", product)
	if actual != BasicProductDescription(product) {
		t.Fatalf("unexpected empty parameter section: %q", actual)
	}
}

func TestDescriptionReadinessDetectsMissingAndStaleParameters(t *testing.T) {
	product := healthyContentProduct()
	product.TechnicalSpecs = `{"Supply voltage":"24 V DC","Interface":"PNP"}`
	product.MetaTitle = "FANUC A06B-6114-H105 Servo Amplifier"
	product.AISEOStatus = "optimized"
	if issues := EvaluateProductDescriptionReadiness(product); len(issues) == 0 {
		t.Fatal("SEO-optimized legacy copy must still need description repair")
	}
	product.Description = BuildAIProductDescription("## Overview\n\n"+product.Description, product)
	if issues := EvaluateProductDescriptionReadiness(product); len(issues) != 0 {
		t.Fatalf("generated description should pass: %+v", issues)
	}
	product.TechnicalSpecs = `{"Supply voltage":"48 V DC","Interface":"PNP"}`
	issues := EvaluateProductDescriptionReadiness(product)
	if len(issues) == 0 || issues[0].Code != "description_parameters_incomplete" {
		t.Fatalf("stale table accepted: %+v", issues)
	}
	product.TechnicalSpecs = "{}"
	if issues := EvaluateProductDescriptionReadiness(product); len(issues) == 0 {
		t.Fatal("missing parameters must be reported")
	}
}

func TestDescriptionParametersExcludeImportMetadata(t *testing.T) {
	product := models.Product{TechnicalSpecs: `{"Manufacturer part number":"ABC-123","Voltage":"24 V DC"}`, Attributes: []models.ProductAttribute{
		{AttributeName: "Vendor", AttributeValue: "OTHER"},
		{AttributeName: "Source", AttributeValue: "https://example.com/import"},
		{AttributeName: "Variants", AttributeValue: "[{price:123}]"},
		{AttributeName: "Tags", AttributeValue: "SKU-ABC"},
	}}
	parameters := ProductDescriptionParameters(product)
	if len(parameters) != 1 || parameters[0].Name != "Voltage" {
		t.Fatalf("import metadata leaked: %+v", parameters)
	}
}

func TestDescriptionReadinessAllowsRepeatedSpecificationValues(t *testing.T) {
	product := healthyContentProduct()
	product.TechnicalSpecs = `{"Rated current":"10 A at 24 V DC according to the saved product rating","Thermal current":"10 A at 24 V DC according to the saved product rating"}`
	product.Description = BuildAIProductDescription("## Overview\n\n"+product.Description, product)
	if issues := EvaluateProductDescriptionReadiness(product); len(issues) != 0 {
		t.Fatalf("valid parameter values rejected: %+v", issues)
	}
}

func TestAutomaticDescriptionPreservesProductSpecificNarrative(t *testing.T) {
	product := models.Product{Brand: "FANUC", Model: "A20B-2002-0520", Name: "FANUC A20B-2002-0520 PCB Board"}
	input := "## Product overview\n\nThe FANUC A20B-2002-0520 is a PCB board supplied as a board-level replacement assembly.\n\n## Replacement considerations\n\nCompare the installed board assembly reference and connector layout before selecting a replacement."
	result := BuildAutomaticProductDescription(input, product)
	if result != input || strings.Contains(result, "catalogue reference") {
		t.Fatalf("product narrative replaced with a generic template: %s", result)
	}
}
