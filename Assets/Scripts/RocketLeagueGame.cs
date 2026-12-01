using UnityEngine;

public sealed class RocketLeagueGame : MonoBehaviour
{
    private const float FieldLength = 30f;
    private const float FieldWidth = 18f;
    private const float GoalHalfWidth = 3.2f;

    private Rigidbody ball;
    private Rigidbody player;
    private Rigidbody opponent;
    private int blueScore;
    private int orangeScore;
    private float resetAt = -1f;
    private bool paused;

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    private static void StartGame()
    {
        if (FindObjectOfType<RocketLeagueGame>() != null)
            return;

        GameObject game = new GameObject("MohammadsRocketLeague");
        DontDestroyOnLoad(game.AddComponent<RocketLeagueGame>());
    }

    private void Start()
    {
        Application.targetFrameRate = 60;
        BuildArena();
        ResetRound();
    }

    private void Update()
    {
        if (Input.GetKeyDown(KeyCode.P))
            paused = !paused;
        if (Input.GetKeyDown(KeyCode.R))
            ResetRound();

        Time.timeScale = paused ? 0f : 1f;

        if (resetAt > 0f && Time.unscaledTime >= resetAt)
        {
            resetAt = -1f;
            ResetRound();
        }

        if (ball == null)
            return;

        if (ball.position.x > FieldLength * 0.5f + 1.5f && Mathf.Abs(ball.position.z) < GoalHalfWidth)
            Score(true);
        else if (ball.position.x < -FieldLength * 0.5f - 1.5f && Mathf.Abs(ball.position.z) < GoalHalfWidth)
            Score(false);
    }

    private void FixedUpdate()
    {
        if (paused || player == null || opponent == null || resetAt > 0f)
            return;

        DrivePlayer();
        DriveOpponent();
    }

    private void BuildArena()
    {
        Camera camera = Camera.main;
        if (camera == null)
        {
            GameObject cameraObject = new GameObject("Arena Camera");
            camera = cameraObject.AddComponent<Camera>();
            camera.tag = "MainCamera";
        }
        camera.transform.position = new Vector3(0f, 27f, -23f);
        camera.transform.rotation = Quaternion.Euler(48f, 0f, 0f);
        camera.fieldOfView = 58f;
        camera.backgroundColor = new Color(0.035f, 0.065f, 0.12f);
        camera.clearFlags = CameraClearFlags.SolidColor;
        RenderSettings.ambientLight = new Color(0.65f, 0.72f, 0.85f);

        if (FindObjectOfType<Light>() == null)
        {
            GameObject lightObject = new GameObject("Arena Light");
            Light sun = lightObject.AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.transform.rotation = Quaternion.Euler(50f, -25f, 0f);
            sun.intensity = 1.25f;
        }

        Material grass = MakeMaterial(new Color(0.08f, 0.42f, 0.25f));
        Material stripe = MakeMaterial(new Color(0.1f, 0.48f, 0.29f));
        Material white = MakeMaterial(new Color(0.82f, 0.92f, 0.87f));
        Material blue = MakeMaterial(new Color(0.12f, 0.52f, 1f));
        Material orange = MakeMaterial(new Color(1f, 0.35f, 0.12f));

        CreateBox("Pitch", Vector3.zero, new Vector3(FieldLength, 0.5f, FieldWidth), grass);
        for (int i = 0; i < 10; i++)
        {
            float x = -13.5f + i * 3f;
            CreateBox("Pitch stripe", new Vector3(x, 0.255f, 0f), new Vector3(1.5f, 0.015f, FieldWidth - 0.6f), stripe, false);
        }
        CreateBox("Halfway line", new Vector3(0f, 0.28f, 0f), new Vector3(0.12f, 0.02f, FieldWidth - 0.4f), white, false);
        CreateRing(Vector3.zero, 3f, white);

        CreateBox("North wall", new Vector3(0f, 0.65f, FieldWidth * 0.5f), new Vector3(FieldLength, 1.3f, 0.35f), white);
        CreateBox("South wall", new Vector3(0f, 0.65f, -FieldWidth * 0.5f), new Vector3(FieldLength, 1.3f, 0.35f), white);
        CreateGoalSide(true, blue, white);
        CreateGoalSide(false, orange, white);
        CreateCar("Player car", new Vector3(-8f, 0.75f, 0f), orange, out player);
        CreateCar("Blue bot", new Vector3(8f, 0.75f, 0f), blue, out opponent);
        CreateBall();
    }

    private void CreateGoalSide(bool right, Material goalMaterial, Material white)
    {
        float side = right ? 1f : -1f;
        float x = side * FieldLength * 0.5f;
        float segmentLength = (FieldWidth - GoalHalfWidth * 2f) * 0.5f;
        float segmentCenter = (GoalHalfWidth + FieldWidth * 0.5f) * 0.5f;
        CreateBox("Goal wall", new Vector3(x, 0.65f, segmentCenter), new Vector3(0.35f, 1.3f, segmentLength), white);
        CreateBox("Goal wall", new Vector3(x, 0.65f, -segmentCenter), new Vector3(0.35f, 1.3f, segmentLength), white);
        CreateBox("Goal back", new Vector3(side * (FieldLength * 0.5f + 2.4f), 1.6f, 0f), new Vector3(0.35f, 3.2f, GoalHalfWidth * 2f), goalMaterial);
        CreateBox("Goal post", new Vector3(x, 0.65f, GoalHalfWidth), new Vector3(0.5f, 1.3f, 0.35f), goalMaterial);
        CreateBox("Goal post", new Vector3(x, 0.65f, -GoalHalfWidth), new Vector3(0.5f, 1.3f, 0.35f), goalMaterial);
        CreateBox("Goal crossbar", new Vector3(x, 2.9f, 0f), new Vector3(0.5f, 0.25f, GoalHalfWidth * 2f), goalMaterial);
    }

    private void CreateCar(string name, Vector3 position, Material body, out Rigidbody car)
    {
        GameObject root = new GameObject(name);
        root.transform.position = position;

        GameObject chassis = GameObject.CreatePrimitive(PrimitiveType.Cube);
        chassis.name = "Chassis";
        chassis.transform.SetParent(root.transform, false);
        chassis.transform.localScale = new Vector3(1.8f, 0.65f, 1.1f);
        chassis.GetComponent<Renderer>().material = body;
        Destroy(chassis.GetComponent<Collider>());

        GameObject cabin = GameObject.CreatePrimitive(PrimitiveType.Cube);
        cabin.name = "Cabin";
        cabin.transform.SetParent(root.transform, false);
        cabin.transform.localPosition = new Vector3(0f, 0.42f, 0f);
        cabin.transform.localScale = new Vector3(0.9f, 0.45f, 0.82f);
        cabin.GetComponent<Renderer>().material = MakeMaterial(new Color(0.1f, 0.16f, 0.22f));
        Destroy(cabin.GetComponent<Collider>());

        car = root.AddComponent<Rigidbody>();
        car.mass = 3f;
        car.drag = 0.65f;
        car.angularDrag = 3f;
        car.constraints = RigidbodyConstraints.FreezePositionY | RigidbodyConstraints.FreezeRotationX | RigidbodyConstraints.FreezeRotationZ;
        car.interpolation = RigidbodyInterpolation.Interpolate;
        car.collisionDetectionMode = CollisionDetectionMode.Continuous;
        car.AddComponent<BoxCollider>().size = new Vector3(1.8f, 0.65f, 1.1f);
    }

    private void CreateBall()
    {
        GameObject sphere = GameObject.CreatePrimitive(PrimitiveType.Sphere);
        sphere.name = "Soccer ball";
        sphere.transform.position = new Vector3(0f, 1.05f, 0f);
        sphere.transform.localScale = Vector3.one * 1.8f;
        sphere.GetComponent<Renderer>().material = MakeMaterial(Color.white);
        ball = sphere.AddComponent<Rigidbody>();
        ball.mass = 1.2f;
        ball.drag = 0.12f;
        ball.angularDrag = 0.08f;
        ball.collisionDetectionMode = CollisionDetectionMode.ContinuousDynamic;
        ball.interpolation = RigidbodyInterpolation.Interpolate;
    }

    private void DrivePlayer()
    {
        float throttle = (IsPressed(KeyCode.W, KeyCode.UpArrow) ? 1f : 0f)
            - (IsPressed(KeyCode.S, KeyCode.DownArrow) ? 1f : 0f);
        float steering = (IsPressed(KeyCode.D, KeyCode.RightArrow) ? 1f : 0f)
            - (IsPressed(KeyCode.A, KeyCode.LeftArrow) ? 1f : 0f);
        float speed = player.velocity.magnitude;
        float direction = Mathf.Sign(Vector3.Dot(player.velocity, player.transform.forward));
        float steerScale = Mathf.Clamp01(speed / 2f) * (direction == 0f ? 1f : direction);
        bool boosting = Input.GetKey(KeyCode.Space);
        player.AddForce(player.transform.forward * throttle * (boosting ? 32f : 20f), ForceMode.Acceleration);
        player.AddTorque(Vector3.up * steering * 5.5f * steerScale, ForceMode.Acceleration);
        player.velocity = Vector3.ClampMagnitude(player.velocity, boosting ? 19f : 13f);
    }

    private static bool IsPressed(KeyCode primary, KeyCode alternate)
    {
        return Input.GetKey(primary) || Input.GetKey(alternate);
    }

    private void DriveOpponent()
    {
        Vector3 flatTarget = ball.position + new Vector3(-1.5f, 0f, 0f) - opponent.position;
        flatTarget.y = 0f;
        if (flatTarget.sqrMagnitude < 0.1f)
            return;

        float angle = Vector3.SignedAngle(opponent.transform.forward, flatTarget, Vector3.up);
        opponent.AddTorque(Vector3.up * Mathf.Clamp(angle / 35f, -1f, 1f) * 5.5f, ForceMode.Acceleration);
        float facing = Vector3.Dot(opponent.transform.forward, flatTarget.normalized);
        opponent.AddForce(opponent.transform.forward * Mathf.Clamp(facing, 0.25f, 1f) * 13f, ForceMode.Acceleration);
        opponent.velocity = Vector3.ClampMagnitude(opponent.velocity, 11f);
    }

    private void Score(bool orangeScored)
    {
        if (resetAt > 0f)
            return;
        if (orangeScored)
            orangeScore++;
        else
            blueScore++;
        resetAt = Time.unscaledTime + 1.5f;
    }

    private void ResetRound()
    {
        if (player == null || opponent == null || ball == null)
            return;
        resetAt = -1f;
        ResetBody(player, new Vector3(-8f, 0.75f, 0f), Quaternion.Euler(0f, 90f, 0f));
        ResetBody(opponent, new Vector3(8f, 0.75f, 0f), Quaternion.Euler(0f, -90f, 0f));
        ResetBody(ball, new Vector3(0f, 1.05f, 0f), Quaternion.identity);
        paused = false;
        Time.timeScale = 1f;
    }

    private static void ResetBody(Rigidbody body, Vector3 position, Quaternion rotation)
    {
        body.position = position;
        body.rotation = rotation;
        body.velocity = Vector3.zero;
        body.angularVelocity = Vector3.zero;
    }

    private void OnGUI()
    {
        GUIStyle score = new GUIStyle(GUI.skin.label)
        {
            alignment = TextAnchor.MiddleCenter,
            fontSize = Mathf.Clamp(Screen.width / 24, 26, 48),
            fontStyle = FontStyle.Bold
        };
        score.normal.textColor = Color.white;
        GUI.Label(new Rect(Screen.width * 0.34f, 12f, Screen.width * 0.32f, 60f), blueScore + "     " + orangeScore, score);

        GUIStyle help = new GUIStyle(GUI.skin.label)
        {
            alignment = TextAnchor.MiddleCenter,
            fontSize = Mathf.Clamp(Screen.width / 90, 12, 18)
        };
        help.normal.textColor = Color.white;
        GUI.Label(new Rect(8f, Screen.height - 42f, Screen.width - 16f, 32f), "WASD / Arrows: drive     SPACE: boost     P: pause     R: reset", help);
        if (paused)
            GUI.Label(new Rect(0f, Screen.height * 0.42f, Screen.width, 56f), "PAUSED", score);
    }

    private static void CreateRing(Vector3 center, float radius, Material material)
    {
        for (int i = 0; i < 48; i++)
        {
            float a = i * Mathf.PI * 2f / 48f;
            float b = (i + 1) * Mathf.PI * 2f / 48f;
            Vector3 p = center + new Vector3(Mathf.Cos(a) * radius, 0.3f, Mathf.Sin(a) * radius);
            Vector3 q = center + new Vector3(Mathf.Cos(b) * radius, 0.3f, Mathf.Sin(b) * radius);
            GameObject segment = GameObject.CreatePrimitive(PrimitiveType.Cube);
            segment.name = "Center circle marking";
            segment.transform.position = (p + q) * 0.5f;
            segment.transform.rotation = Quaternion.LookRotation(q - p);
            segment.transform.localScale = new Vector3(0.08f, 0.025f, Vector3.Distance(p, q));
            segment.GetComponent<Renderer>().material = material;
            Destroy(segment.GetComponent<Collider>());
        }
    }

    private static void CreateBox(string name, Vector3 position, Vector3 size, Material material, bool collider = true)
    {
        GameObject box = GameObject.CreatePrimitive(PrimitiveType.Cube);
        box.name = name;
        box.transform.position = position;
        box.transform.localScale = size;
        box.GetComponent<Renderer>().material = material;
        if (!collider)
            Destroy(box.GetComponent<Collider>());
    }

    private static Material MakeMaterial(Color color)
    {
        Material material = new Material(Shader.Find("Standard"));
        material.color = color;
        return material;
    }
}
