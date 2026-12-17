import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "isced-f-2013.json"

SOURCE_URL = (
    "https://www.uis.unesco.org/sites/default/files/medias/fichiers/"
    "2025/04/international-standard-classification-of-education-fields-of-"
    "education-and-training-2013-detailed-field-descriptions-2015-en.pdf"
)

SOURCE_SHA256 = (
    "3f463bb91d7ae89f17f12fcbd53d7746db46c81c140e49183518b8d7804e8564"
)

# Format: code | parentCode | official title
RAW = """
00||Generic programmes and qualifications
000|00|Generic programmes and qualifications not further defined
0000|000|Generic programmes and qualifications not further defined
001|00|Basic programmes and qualifications
0011|001|Basic programmes and qualifications
002|00|Literacy and numeracy
0021|002|Literacy and numeracy
003|00|Personal skills and development
0031|003|Personal skills and development
009|00|Generic programmes and qualifications not elsewhere classified
0099|009|Generic programmes and qualifications not elsewhere classified
01||Education
011|01|Education
0110|011|Education not further defined
0111|011|Education science
0112|011|Training for pre-school teachers
0113|011|Teacher training without subject specialisation
0114|011|Teacher training with subject specialisation
0119|011|Education not elsewhere classified
018|01|Inter-disciplinary programmes and qualifications involving education
0188|018|Inter-disciplinary programmes and qualifications involving education
02||Arts and humanities
020|02|Arts and humanities not further defined
0200|020|Arts and humanities not further defined
021|02|Arts
0210|021|Arts not further defined
0211|021|Audio-visual techniques and media production
0212|021|Fashion, interior and industrial design
0213|021|Fine arts
0214|021|Handicrafts
0215|021|Music and performing arts
0219|021|Arts not elsewhere classified
022|02|Humanities (except languages)
0220|022|Humanities (except languages) not further defined
0221|022|Religion and theology
0222|022|History and archaeology
0223|022|Philosophy and ethics
0229|022|Humanities (except languages) not elsewhere classified
023|02|Languages
0230|023|Languages not further defined
0231|023|Language acquisition
0232|023|Literature and linguistics
0239|023|Languages not elsewhere classified
028|02|Inter-disciplinary programmes and qualifications involving arts and humanities
0288|028|Inter-disciplinary programmes and qualifications involving arts and humanities
029|02|Arts and humanities not elsewhere classified
0299|029|Arts and humanities not elsewhere classified
03||Social sciences, journalism and information
030|03|Social sciences, journalism and information not further defined
0300|030|Social sciences, journalism and information not further defined
031|03|Social and behavioural sciences
0310|031|Social and behavioural sciences not further defined
0311|031|Economics
0312|031|Political sciences and civics
0313|031|Psychology
0314|031|Sociology and cultural studies
0319|031|Social and behavioural sciences not elsewhere classified
032|03|Journalism and information
0320|032|Journalism and information not further defined
0321|032|Journalism and reporting
0322|032|Library, information and archival studies
0329|032|Journalism and information not elsewhere classified
038|03|Inter-disciplinary programmes and qualifications involving social sciences, journalism and information
0388|038|Inter-disciplinary programmes and qualifications involving social sciences, journalism and information
039|03|Social sciences, journalism and information not elsewhere classified
0399|039|Social sciences, journalism and information not elsewhere classified
04||Business, administration and law
040|04|Business, administration and law not further defined
0400|040|Business, administration and law not further defined
041|04|Business and administration
0410|041|Business and administration not further defined
0411|041|Accounting and taxation
0412|041|Finance, banking and insurance
0413|041|Management and administration
0414|041|Marketing and advertising
0415|041|Secretarial and office work
0416|041|Wholesale and retail sales
0417|041|Work skills
0419|041|Business and administration not elsewhere classified
042|04|Law
0421|042|Law
048|04|Inter-disciplinary programmes and qualifications involving business, administration and law
0488|048|Inter-disciplinary programmes and qualifications involving business, administration and law
049|04|Business, administration and law not elsewhere classified
0499|049|Business, administration and law not elsewhere classified
05||Natural sciences, mathematics and statistics
050|05|Natural sciences, mathematics and statistics not further defined
0500|050|Natural sciences, mathematics and statistics not further defined
051|05|Biological and related sciences
0510|051|Biological and related sciences not further defined
0511|051|Biology
0512|051|Biochemistry
0519|051|Biological and related sciences not elsewhere classified
052|05|Environment
0520|052|Environment not further defined
0521|052|Environmental sciences
0522|052|Natural environments and wildlife
0529|052|Environment not elsewhere classified
053|05|Physical sciences
0530|053|Physical sciences not further defined
0531|053|Chemistry
0532|053|Earth sciences
0533|053|Physics
0539|053|Physical sciences not elsewhere classified
054|05|Mathematics and statistics
0540|054|Mathematics and statistics not further defined
0541|054|Mathematics
0542|054|Statistics
058|05|Inter-disciplinary programmes and qualifications involving natural sciences, mathematics and statistics
0588|058|Inter-disciplinary programmes and qualifications involving natural sciences, mathematics and statistics
059|05|Natural sciences, mathematics and statistics not elsewhere classified
0599|059|Natural sciences, mathematics and statistics not elsewhere classified
06||Information and Communication Technologies (ICTs)
061|06|Information and Communication Technologies (ICTs)
0610|061|Information and Communication Technologies (ICTs) not further defined
0611|061|Computer use
0612|061|Database and network design and administration
0613|061|Software and applications development and analysis
0619|061|Information and Communication Technologies (ICTs) not elsewhere classified
068|06|Inter-disciplinary programmes and qualifications involving Information and Communication Technologies (ICTs)
0688|068|Inter-disciplinary programmes and qualifications involving Information and Communication Technologies (ICTs)
07||Engineering, manufacturing and construction
070|07|Engineering, manufacturing and construction not further defined
0700|070|Engineering, manufacturing and construction not further defined
071|07|Engineering and engineering trades
0710|071|Engineering and engineering trades not further defined
0711|071|Chemical engineering and processes
0712|071|Environmental protection technology
0713|071|Electricity and energy
0714|071|Electronics and automation
0715|071|Mechanics and metal trades
0716|071|Motor vehicles, ships and aircraft
0719|071|Engineering and engineering trades not elsewhere classified
072|07|Manufacturing and processing
0720|072|Manufacturing and processing not further defined
0721|072|Food processing
0722|072|Materials (glass, paper, plastic and wood)
0723|072|Textiles (clothes, footwear and leather)
0724|072|Mining and extraction
0729|072|Manufacturing and processing not elsewhere classified
073|07|Architecture and construction
0730|073|Architecture and construction not further defined
0731|073|Architecture and town planning
0732|073|Building and civil engineering
078|07|Inter-disciplinary programmes and qualifications involving engineering, manufacturing and construction
0788|078|Inter-disciplinary programmes and qualifications involving engineering, manufacturing and construction
079|07|Engineering, manufacturing and construction not elsewhere classified
0799|079|Engineering, manufacturing and construction not elsewhere classified
08||Agriculture, forestry, fisheries and veterinary
080|08|Agriculture, forestry, fisheries and veterinary not further defined
0800|080|Agriculture, forestry, fisheries and veterinary not further defined
081|08|Agriculture
0810|081|Agriculture not further defined
0811|081|Crop and livestock production
0812|081|Horticulture
0819|081|Agriculture not elsewhere classified
082|08|Forestry
0821|082|Forestry
083|08|Fisheries
0831|083|Fisheries
084|08|Veterinary
0841|084|Veterinary
088|08|Inter-disciplinary programmes and qualifications involving agriculture, forestry, fisheries and veterinary
0888|088|Inter-disciplinary programmes and qualifications involving agriculture, forestry, fisheries and veterinary
089|08|Agriculture, forestry, fisheries and veterinary not elsewhere classified
0899|089|Agriculture, forestry, fisheries and veterinary not elsewhere classified
09||Health and welfare
090|09|Health and welfare not further defined
0900|090|Health and welfare not further defined
091|09|Health
0910|091|Health not further defined
0911|091|Dental studies
0912|091|Medicine
0913|091|Nursing and midwifery
0914|091|Medical diagnostic and treatment technology
0915|091|Therapy and rehabilitation
0916|091|Pharmacy
0917|091|Traditional and complementary medicine and therapy
0919|091|Health not elsewhere classified
092|09|Welfare
0920|092|Welfare not further defined
0921|092|Care of the elderly and of disabled adults
0922|092|Child care and youth services
0923|092|Social work and counselling
0929|092|Welfare not elsewhere classified
098|09|Inter-disciplinary programmes and qualifications involving health and welfare
0988|098|Inter-disciplinary programmes and qualifications involving health and welfare
099|09|Health and welfare not elsewhere classified
0999|099|Health and welfare not elsewhere classified
10||Services
100|10|Services not further defined
1000|100|Services not further defined
101|10|Personal services
1010|101|Personal services not further defined
1011|101|Domestic services
1012|101|Hair and beauty services
1013|101|Hotel, restaurants and catering
1014|101|Sports
1015|101|Travel, tourism and leisure
1019|101|Personal services not elsewhere classified
102|10|Hygiene and occupational health services
1020|102|Hygiene and occupational health services not further defined
1021|102|Community sanitation
1022|102|Occupational health and safety
1029|102|Hygiene and occupational health services not elsewhere classified
103|10|Security services
1030|103|Security services not further defined
1031|103|Military and defence
1032|103|Protection of persons and property
1039|103|Security services not elsewhere classified
104|10|Transport services
1041|104|Transport services
108|10|Inter-disciplinary programmes and qualifications involving services
1088|108|Inter-disciplinary programmes and qualifications involving services
109|10|Services not elsewhere classified
1099|109|Services not elsewhere classified
99||Field unknown
999|99|Field unknown
9999|999|Field unknown
"""

fields = []
seen = set()

for line_number, line in enumerate(RAW.strip().splitlines(), start=1):
    parts = line.split("|", 2)
    if len(parts) != 3:
        raise ValueError(f"Invalid data row {line_number}: {line!r}")

    code, parent_code, title = (part.strip() for part in parts)

    if code in seen:
        raise ValueError(f"Duplicate code: {code}")
    seen.add(code)

    level_by_length = {2: "broad", 3: "narrow", 4: "detailed"}
    if len(code) not in level_by_length:
        raise ValueError(f"Invalid code length: {code}")

    fields.append({
        "code": code,
        "title": title,
        "level": level_by_length[len(code)],
        "parentCode": parent_code or None,
    })

payload = {
    "dataset": "ISCED-F",
    "classificationVersion": "2013",
    "source": {
        "publisher": "UNESCO Institute for Statistics",
        "documentTitle": (
            "International Standard Classification of Education: "
            "Fields of Education and Training 2013 — Detailed Field "
            "Descriptions"
        ),
        "publicationYear": 2015,
        "sourceUrl": SOURCE_URL,
        "sourceSha256": SOURCE_SHA256,
        "hierarchySource": "Appendix I — Fields of education and training",
        "crossReferenceSource": "Appendix II — Numerical code list",
    },
    "fields": fields,
}

OUTPUT.write_text(
    json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)

counts = {
    level: sum(1 for item in fields if item["level"] == level)
    for level in ("broad", "narrow", "detailed")
}

print(f"Created: {OUTPUT}")
print(f"Total entries: {len(fields)}")
for level, count in counts.items():
    print(f"{level.capitalize()}: {count}")
